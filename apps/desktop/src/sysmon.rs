//! CPU, RAM and GPU load for the system monitor in the bottom panel
//! (`features/workspace/SystemMonitor.tsx`). The frontend polls
//! `system_stats` every 2 s, only while the monitor is on screen, so the
//! cost is one small refresh per poll. The process breakdown (JenderalCode
//! and the programs it started: shells, agent CLIs, language servers, dev
//! servers) is only gathered when the popover asks for it (`detail`).

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Serialize)]
pub struct SystemStats {
    /// Whole machine, 0–100.
    pub cpu_percent: f32,
    pub cpu_count: usize,
    pub mem_used: u64,
    pub mem_total: u64,
    /// Busiest GPU, 0–100; `None` when it cannot be read on this system.
    pub gpu_percent: Option<f32>,
    /// Only with `detail`.
    pub app: Option<AppUsage>,
}

#[derive(Serialize)]
pub struct AppUsage {
    /// Share of the whole machine, 0–100.
    pub cpu_percent: f32,
    pub mem_bytes: u64,
    /// By program name, most memory first (at most [`MAX_GROUPS`]).
    pub processes: Vec<ProcessGroup>,
}

#[derive(Serialize)]
pub struct ProcessGroup {
    pub name: String,
    pub count: u32,
    pub cpu_percent: f32,
    pub mem_bytes: u64,
}

const MAX_GROUPS: usize = 8;

static SYSTEM: Mutex<Option<System>> = Mutex::new(None);

pub fn stats(detail: bool) -> Result<SystemStats, String> {
    let mut guard = SYSTEM.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_none() {
        let mut sys = System::new().map_err(|e| e.to_string())?;
        // CPU usage is a difference between two refreshes: prime it.
        sys.refresh_cpu_usage();
        *guard = Some(sys);
    }
    let sys = guard.as_mut().expect("initialised above");
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let cpu_count = sys.cpus().len().max(1);
    let app = detail.then(|| {
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_cpu().with_memory(),
        );
        app_usage(sys, cpu_count)
    });
    Ok(SystemStats {
        cpu_percent: sys.global_cpu_usage().clamp(0.0, 100.0),
        cpu_count,
        mem_used: sys.used_memory(),
        mem_total: sys.total_memory(),
        gpu_percent: gpu::utilization(),
        app,
    })
}

/// This process and all its descendants, grouped by program name.
fn app_usage(sys: &System, cpu_count: usize) -> AppUsage {
    let procs = sys.processes();
    let parents: Vec<(Pid, Option<Pid>)> =
        procs.iter().map(|(pid, p)| (*pid, p.parent())).collect();
    let tree = descendants(sysinfo::get_current_pid().ok(), &parents);
    let mut groups: HashMap<String, ProcessGroup> = HashMap::new();
    let (mut cpu, mut mem) = (0.0f32, 0u64);
    for pid in &tree {
        let Some(p) = procs.get(pid) else { continue };
        let name = p.name().to_string_lossy().into_owned();
        let pcpu = p.cpu_usage() / cpu_count as f32;
        cpu += pcpu;
        mem += p.memory();
        let g = groups.entry(name.clone()).or_insert(ProcessGroup {
            name,
            count: 0,
            cpu_percent: 0.0,
            mem_bytes: 0,
        });
        g.count += 1;
        g.cpu_percent += pcpu;
        g.mem_bytes += p.memory();
    }
    let mut processes: Vec<ProcessGroup> = groups.into_values().collect();
    processes.sort_by(|a, b| b.mem_bytes.cmp(&a.mem_bytes));
    processes.truncate(MAX_GROUPS);
    AppUsage {
        cpu_percent: cpu.min(100.0),
        mem_bytes: mem,
        processes,
    }
}

/// `root` and every process whose parent chain leads to it.
fn descendants(root: Option<Pid>, parents: &[(Pid, Option<Pid>)]) -> HashSet<Pid> {
    let mut set = HashSet::new();
    let Some(root) = root else { return set };
    set.insert(root);
    loop {
        let before = set.len();
        for (pid, parent) in parents {
            if parent.is_some_and(|pp| set.contains(&pp)) {
                set.insert(*pid);
            }
        }
        if set.len() == before {
            return set;
        }
    }
}

mod gpu {
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicBool, Ordering};

    /// Set once a source failed, so it is not spawned again every poll.
    static NVIDIA_SMI_MISSING: AtomicBool = AtomicBool::new(false);
    #[cfg(target_os = "macos")]
    static IOREG_FAILED: AtomicBool = AtomicBool::new(false);

    pub fn utilization() -> Option<f32> {
        #[cfg(target_os = "macos")]
        if let Some(v) = macos() {
            return Some(v);
        }
        #[cfg(target_os = "linux")]
        if let Some(v) = linux_sysfs() {
            return Some(v);
        }
        nvidia_smi()
    }

    /// Apple GPUs (and Intel/AMD ones in Macs) report "Device Utilization %"
    /// in their IOAccelerator statistics; no admin rights needed.
    #[cfg(target_os = "macos")]
    fn macos() -> Option<f32> {
        if IOREG_FAILED.load(Ordering::Relaxed) {
            return None;
        }
        let out = run(Command::new("/usr/sbin/ioreg").args([
            "-r",
            "-d",
            "1",
            "-w",
            "0",
            "-c",
            "IOAccelerator",
        ]));
        let v = out.as_deref().and_then(parse_ioreg);
        if v.is_none() {
            IOREG_FAILED.store(true, Ordering::Relaxed);
        }
        v
    }

    /// AMD (and some Intel) GPUs expose `gpu_busy_percent` in sysfs.
    #[cfg(target_os = "linux")]
    fn linux_sysfs() -> Option<f32> {
        let mut best: Option<f32> = None;
        for entry in std::fs::read_dir("/sys/class/drm").ok()?.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if !name.starts_with("card") || name.contains('-') {
                continue;
            }
            if let Ok(s) = std::fs::read_to_string(entry.path().join("device/gpu_busy_percent")) {
                if let Ok(v) = s.trim().parse::<f32>() {
                    best = Some(best.map_or(v, |b| b.max(v)));
                }
            }
        }
        best
    }

    fn nvidia_smi() -> Option<f32> {
        if NVIDIA_SMI_MISSING.load(Ordering::Relaxed) {
            return None;
        }
        let mut cmd = Command::new("nvidia-smi");
        cmd.args([
            "--query-gpu=utilization.gpu",
            "--format=csv,noheader,nounits",
        ]);
        let v = run(&mut cmd).as_deref().and_then(parse_numbers_max);
        if v.is_none() {
            NVIDIA_SMI_MISSING.store(true, Ordering::Relaxed);
        }
        v
    }

    fn run(cmd: &mut Command) -> Option<String> {
        jcode_tool_terminal::hide_console(cmd);
        let out = cmd
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    }

    /// Highest `"Device Utilization %"=N` in `ioreg` output.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) fn parse_ioreg(out: &str) -> Option<f32> {
        const KEY: &str = "\"Device Utilization %\"=";
        let mut best: Option<f32> = None;
        let mut rest = out;
        while let Some(i) = rest.find(KEY) {
            rest = &rest[i + KEY.len()..];
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(v) = digits.parse::<f32>() {
                best = Some(best.map_or(v, |b| b.max(v)));
            }
        }
        best.map(|v| v.min(100.0))
    }

    /// Highest number, one per line (nvidia-smi prints one line per GPU).
    pub(super) fn parse_numbers_max(out: &str) -> Option<f32> {
        out.lines()
            .filter_map(|l| l.trim().parse::<f32>().ok())
            .fold(None, |best: Option<f32>, v| {
                Some(best.map_or(v, |b| b.max(v)))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn descendants_follow_parent_chains() {
        let p = |n: u32| Pid::from_u32(n);
        let parents = vec![
            (p(1), None),
            (p(10), Some(p(1))),
            (p(11), Some(p(10))),
            (p(12), Some(p(11))),
            (p(20), Some(p(1))),
            (p(30), Some(p(99))),
        ];
        let set = descendants(Some(p(10)), &parents);
        assert_eq!(set, [p(10), p(11), p(12)].into_iter().collect());
        assert!(descendants(None, &parents).is_empty());
    }

    #[test]
    fn gpu_outputs_are_parsed() {
        let ioreg = r#"| "PerformanceStatistics" = {"In use system memory"=123,"Device Utilization %"=37,"Renderer Utilization %"=30}
| "PerformanceStatistics" = {"Device Utilization %"=5}"#;
        assert_eq!(gpu::parse_ioreg(ioreg), Some(37.0));
        assert_eq!(gpu::parse_ioreg("nothing"), None);
        assert_eq!(gpu::parse_numbers_max("12\n 80 \n"), Some(80.0));
        assert_eq!(gpu::parse_numbers_max("No devices were found"), None);
    }

    #[test]
    fn stats_read_the_machine() {
        let s = stats(true).expect("stats");
        assert!(s.mem_total > 0 && s.mem_used <= s.mem_total);
        assert!((0.0..=100.0).contains(&s.cpu_percent));
        let app = s.app.expect("detail");
        assert!(app.mem_bytes > 0, "this test process uses memory");
    }
}
