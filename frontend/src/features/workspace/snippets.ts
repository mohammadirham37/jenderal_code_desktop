/** Built-in code snippets for the editor (like VS Code's): type the prefix,
 *  pick it from the suggestions, then Tab / Shift+Tab move between the
 *  `${n:placeholder}` fields. Keyed by the editor language (`languageOf`). */
import { completeFromList, snippetCompletion, type Completion, type CompletionSource } from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";

type Snip = [prefix: string, body: string, detail: string];

const JS: Snip[] = [
  ["log", "console.log(${1:value});", "console.log"],
  ["fn", "function ${1:name}(${2:params}) {\n\t${3}\n}", "function"],
  ["afn", "async function ${1:name}(${2:params}) {\n\t${3}\n}", "async function"],
  ["arrow", "const ${1:name} = (${2:params}) => {\n\t${3}\n};", "arrow function"],
  ["if", "if (${1:condition}) {\n\t${2}\n}", "if"],
  ["ife", "if (${1:condition}) {\n\t${2}\n} else {\n\t${3}\n}", "if / else"],
  ["for", "for (let ${1:i} = 0; ${1:i} < ${2:items}.length; ${1:i}++) {\n\t${3}\n}", "for loop"],
  ["forof", "for (const ${1:item} of ${2:items}) {\n\t${3}\n}", "for…of"],
  ["foreach", "${1:items}.forEach((${2:item}) => {\n\t${3}\n});", "forEach"],
  ["map", "${1:items}.map((${2:item}) => ${3:item})", "map"],
  ["try", "try {\n\t${1}\n} catch (${2:error}) {\n\t${3}\n}", "try / catch"],
  ["switch", "switch (${1:value}) {\n\tcase ${2:x}:\n\t\t${3}\n\t\tbreak;\n\tdefault:\n\t\t${4}\n}", "switch"],
  ["class", "class ${1:Name} {\n\tconstructor(${2}) {\n\t\t${3}\n\t}\n}", "class"],
  ["imp", "import { ${2:name} } from \"${1:module}\";", "import"],
  ["impd", "import ${2:name} from \"${1:module}\";", "import default"],
  ["exp", "export const ${1:name} = ${2:value};", "export const"],
  ["await", "const ${1:result} = await ${2:promise};", "await"],
  ["fetch", "const ${1:res} = await fetch(${2:url});\nconst ${3:data} = await ${1:res}.json();", "fetch JSON"],
  ["timeout", "setTimeout(() => {\n\t${2}\n}, ${1:1000});", "setTimeout"],
];

const TS: Snip[] = [
  ["interface", "interface ${1:Name} {\n\t${2:key}: ${3:string};\n}", "interface"],
  ["type", "type ${1:Name} = ${2:string};", "type alias"],
  ["enum", "enum ${1:Name} {\n\t${2:A},\n}", "enum"],
];

const REACT: Snip[] = [
  ["rfc", "export function ${1:Component}(${2:props}) {\n\treturn (\n\t\t<div>${3}</div>\n\t);\n}", "React component"],
  ["us", "const [${1:value}, set${2:Value}] = useState(${3:initial});", "useState"],
  ["ue", "useEffect(() => {\n\t${1}\n}, [${2}]);", "useEffect"],
  ["um", "const ${1:value} = useMemo(() => ${2:compute}, [${3}]);", "useMemo"],
  ["uc", "const ${1:fn} = useCallback((${2}) => {\n\t${3}\n}, [${4}]);", "useCallback"],
  ["ur", "const ${1:ref} = useRef(${2:null});", "useRef"],
];

const PY: Snip[] = [
  ["def", "def ${1:name}(${2:args}):\n\t${3:pass}", "function"],
  ["adef", "async def ${1:name}(${2:args}):\n\t${3:pass}", "async function"],
  ["class", "class ${1:Name}:\n\tdef __init__(self${2:, args}):\n\t\t${3:pass}", "class"],
  ["if", "if ${1:condition}:\n\t${2:pass}", "if"],
  ["ife", "if ${1:condition}:\n\t${2:pass}\nelse:\n\t${3:pass}", "if / else"],
  ["for", "for ${1:item} in ${2:items}:\n\t${3:pass}", "for loop"],
  ["while", "while ${1:condition}:\n\t${2:pass}", "while"],
  ["try", "try:\n\t${1:pass}\nexcept ${2:Exception} as ${3:e}:\n\t${4:raise}", "try / except"],
  ["with", "with ${1:open(path)} as ${2:f}:\n\t${3:pass}", "with"],
  ["main", "if __name__ == \"__main__\":\n\t${1:main()}", "__main__ guard"],
  ["lc", "[${1:x} for ${1:x} in ${2:items}]", "list comprehension"],
  ["print", "print(f\"${1}\")", "print f-string"],
];

const RUST: Snip[] = [
  ["fn", "fn ${1:name}(${2}) -> ${3:()} {\n\t${4}\n}", "function"],
  ["pfn", "pub fn ${1:name}(${2}) -> ${3:()} {\n\t${4}\n}", "pub function"],
  ["afn", "async fn ${1:name}(${2}) -> ${3:()} {\n\t${4}\n}", "async function"],
  ["struct", "#[derive(Debug, Clone)]\npub struct ${1:Name} {\n\t${2:field}: ${3:String},\n}", "struct"],
  ["enum", "#[derive(Debug, Clone)]\npub enum ${1:Name} {\n\t${2:Variant},\n}", "enum"],
  ["impl", "impl ${1:Type} {\n\t${2}\n}", "impl"],
  ["match", "match ${1:value} {\n\t${2:pattern} => ${3},\n\t_ => ${4},\n}", "match"],
  ["iflet", "if let Some(${1:x}) = ${2:option} {\n\t${3}\n}", "if let Some"],
  ["for", "for ${1:item} in ${2:items} {\n\t${3}\n}", "for loop"],
  ["test", "#[test]\nfn ${1:it_works}() {\n\t${2}\n}", "test"],
  ["tmod", "#[cfg(test)]\nmod tests {\n\tuse super::*;\n\n\t#[test]\n\tfn ${1:it_works}() {\n\t\t${2}\n\t}\n}", "test module"],
  ["println", "println!(\"${1}{:?}\", ${2});", "println!"],
];

const GO: Snip[] = [
  ["func", "func ${1:name}(${2}) ${3:error} {\n\t${4}\n}", "function"],
  ["meth", "func (${1:r} *${2:Type}) ${3:Name}(${4}) ${5:error} {\n\t${6}\n}", "method"],
  ["iferr", "if err != nil {\n\treturn ${1:err}\n}", "if err != nil"],
  ["for", "for ${1:i} := 0; ${1:i} < ${2:n}; ${1:i}++ {\n\t${3}\n}", "for loop"],
  ["forr", "for ${1:_}, ${2:v} := range ${3:items} {\n\t${4}\n}", "for range"],
  ["struct", "type ${1:Name} struct {\n\t${2:Field} ${3:string}\n}", "struct"],
  ["interface", "type ${1:Name} interface {\n\t${2:Method}()\n}", "interface"],
  ["test", "func Test${1:Name}(t *testing.T) {\n\t${2}\n}", "test"],
  ["main", "package main\n\nfunc main() {\n\t${1}\n}", "main"],
  ["pf", "fmt.Printf(\"${1}\\n\", ${2})", "fmt.Printf"],
  ["go", "go func() {\n\t${1}\n}()", "goroutine"],
];

const PHP: Snip[] = [
  ["fn", "function ${1:name}(${2}): ${3:void}\n{\n\t${4}\n}", "function"],
  ["pubf", "public function ${1:name}(${2}): ${3:void}\n{\n\t${4}\n}", "public method"],
  ["class", "class ${1:Name}\n{\n\tpublic function __construct(${2})\n\t{\n\t\t${3}\n\t}\n}", "class"],
  ["if", "if (${1:condition}) {\n\t${2}\n}", "if"],
  ["foreach", "foreach (${1:$items} as ${2:$item}) {\n\t${3}\n}", "foreach"],
  ["try", "try {\n\t${1}\n} catch (${2:\\Exception} ${3:$e}) {\n\t${4}\n}", "try / catch"],
  ["dd", "dd(${1});", "dd() (Laravel)"],
  ["route", "Route::${1:get}('${2:/path}', [${3:Controller}::class, '${4:index}']);", "Route (Laravel)"],
];

const HTML: Snip[] = [
  ["html5", "<!doctype html>\n<html lang=\"${1:en}\">\n<head>\n\t<meta charset=\"utf-8\">\n\t<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n\t<title>${2:Title}</title>\n</head>\n<body>\n\t${3}\n</body>\n</html>", "HTML5 document"],
  ["div", "<div class=\"${1}\">${2}</div>", "div with class"],
  ["a", "<a href=\"${1:#}\">${2}</a>", "link"],
  ["img", "<img src=\"${1}\" alt=\"${2}\">", "image"],
  ["ul", "<ul>\n\t<li>${1}</li>\n</ul>", "list"],
  ["form", "<form action=\"${1}\" method=\"${2:post}\">\n\t${3}\n</form>", "form"],
  ["script", "<script src=\"${1}\"></script>", "script"],
];

const CSS: Snip[] = [
  ["flex", "display: flex;\nalign-items: ${1:center};\njustify-content: ${2:center};", "flex center"],
  ["grid", "display: grid;\ngrid-template-columns: ${1:repeat(3, 1fr)};\ngap: ${2:1rem};", "grid"],
  ["media", "@media (max-width: ${1:768px}) {\n\t${2}\n}", "media query"],
];

const MD: Snip[] = [
  ["code", "```${1:lang}\n${2}\n```", "code block"],
  ["link", "[${1:text}](${2:url})", "link"],
  ["table", "| ${1:A} | ${2:B} |\n|---|---|\n| ${3} | ${4} |", "table"],
];

const SH: Snip[] = [
  ["shebang", "#!/usr/bin/env bash\nset -euo pipefail\n\n${1}", "bash script header"],
  ["if", "if [[ ${1:condition} ]]; then\n\t${2}\nfi", "if"],
  ["for", "for ${1:x} in ${2:items}; do\n\t${3}\ndone", "for loop"],
];

function snippetsFor(lang: string): Snip[] {
  switch (lang) {
    case "javascript":
      return JS;
    case "jsx":
      return [...JS, ...REACT];
    case "typescript":
      return [...JS, ...TS];
    case "tsx":
      return [...JS, ...TS, ...REACT];
    case "python":
      return PY;
    case "rust":
      return RUST;
    case "go":
      return GO;
    case "php":
      return PHP;
    case "html":
      return HTML;
    case "css":
    case "scss":
      return CSS;
    case "markdown":
      return MD;
    case "bash":
      return SH;
    default:
      return [];
  }
}

/** Completion entries for the language (used by tests and the source). */
export function snippetCompletions(lang: string): Completion[] {
  return snippetsFor(lang).map(([label, body, detail]) =>
    snippetCompletion(body, { label, detail, type: "snippet", boost: -1 }),
  );
}

/** Completion source offering the language's snippets after a word. */
export function snippetSource(lang: string): CompletionSource | null {
  const items = snippetCompletions(lang);
  return items.length ? completeFromList(items) : null;
}

/** Editor extension adding the snippets to whatever the language completes
 *  (keywords, HTML tags, CSS properties, …) instead of replacing it. */
export function snippetExtension(lang: string): Extension {
  const source = snippetSource(lang);
  return source ? EditorState.languageData.of(() => [{ autocomplete: source }]) : [];
}
