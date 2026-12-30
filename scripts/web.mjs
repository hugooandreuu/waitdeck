// An optional single-file copy of the static T3 client. Does not read a Waitdeck
// profile, start a server or contact T3. The web page itself needs no Node runtime.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = new URL("../docs/connect/",import.meta.url);
const read = file => readFileSync(new URL(file,site),"utf8").replace(/\r\n/g,"\n");
const hash = source => "'sha256-"+createHash("sha256").update(source).digest("base64")+"'";

export function buildWeb() {
  const page = read("index.html"), css = read("connect.css");
  const languages = readdirSync(new URL("../preview/lang/",site))
    .filter(f=>/^[a-z]{2}(?:-[A-Z]{2})?\.js$/.test(f)).sort();
  const scripts = [
    read("../preview/i18n.js"), ...languages.map(f=>read("../preview/lang/"+f)),
    "for (const k of Object.keys(WAITDECK_I18N)) if (k !== 'en') WAITDECK_I18N[k] = WAITDECK_LANGS.fill(WAITDECK_I18N.en,WAITDECK_I18N[k]);",
    read("client.js"),read("app.js"),
  ].join("\n;\n").replace(/<\/script/gi,"<\\/script");
  if (/<\/style/i.test(css)) throw Error("Unexpected style terminator");
  const copy = page
    .replace('href="../preview/index.html"','href="https://hugooandreuu.github.io/waitdeck/preview/"')
    .replace("script-src 'self'; style-src 'self';", "script-src "+hash(scripts)+"; style-src "+hash(css)+";")
    .replace('<link rel="stylesheet" href="connect.css">',()=>"<style>"+css+"</style>")
    .replace(/<script src="\.\.\/preview\/i18n.js"><\/script>\s*<script src="client.js"><\/script>\s*<script src="app.js"><\/script>/,
      ()=>"<script>"+scripts+"</script>");
  if (/<script src=|<link rel="stylesheet"|script-src 'self'|style-src 'self'/.test(copy)) {
    throw Error("Unexpected Waitdeck Web source layout");
  }
  return copy;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file || !/\.html$/i.test(file)) throw Error("Usage: node scripts/web.mjs path/to/Waitdeck-Web.html");
  const copy = buildWeb();
  writeFileSync(file,copy,{flag:"wx"});
  console.log(createHash("sha256").update(copy).digest("hex")+"  "+file);
}
