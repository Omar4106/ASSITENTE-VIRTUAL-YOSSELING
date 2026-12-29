const ts = require('typescript');
const fs = require('node:fs');
const result = ts.transpileModule(fs.readFileSync('lib/offline-brain.ts','utf8'), {
  compilerOptions:{module:ts.ModuleKind.ESNext, target:ts.ScriptTarget.ES2020, removeComments:true}
});
fs.writeFileSync('capacitor-web/offline-brain.js', result.outputText);
