// What macOS and Linux run at sign-in: a LaunchAgent and an autostart entry. Each is written from a list of words and read
// back into it; a file counts as ours only if writing its words again gives the very same text. Windows has its own, in install.js.
const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unxml = (s) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
// Desktop Entry rules: every word in quotes, with a backslash before " ` $ \; then every backslash doubled, and every "%" too.
const quote = (s) => `"${s.replace(/["`$\\]/g, "\\$&").replaceAll("\\", "\\\\").replaceAll("%", "%%")}"`;
const unquote = (line) => [...line.replaceAll("%%", "%").replaceAll("\\\\", "\\").matchAll(/"((?:\\.|[^"\\])*)"/g)].map(([, word]) => word.replace(/\\(.)/g, "$1"));

export const FORMATS = {
  darwin: {
    render: (words) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Made by waitdeck-map -->
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.waitdeck.map</string>
  <key>ProgramArguments</key>
  <array>
${words.map((word) => `    <string>${xml(word)}</string>\n`).join("")}  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`,
    words: (text) => [...text.matchAll(/^ {4}<string>(.*)<\/string>$/gm)].map(([, word]) => unxml(word)),
  },
  linux: {
    render: (words) => `# Made by waitdeck-map
[Desktop Entry]
Type=Application
Name=Waitdeck map
Exec=${words.map(quote).join(" ")}
Terminal=false
NoDisplay=true
`,
    words: (text) => unquote(/^Exec=(.*)$/m.exec(text)?.[1] ?? ""),
  },
};
