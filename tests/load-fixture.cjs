const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { compileFunction } = require('node:vm');
const ts = require('typescript');

// Exercise the real TypeScript modules without loading credentials or contacting providers.
function load(file, deps = {}, globals = {}) {
  const source = readFileSync(resolve(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  compileFunction(outputText, ['require', 'exports', ...Object.keys(globals)])(
    name => {
      if (!Object.hasOwn(deps, name)) throw new Error('Unmocked dependency ' + name);
      return deps[name];
    }, exports, ...Object.values(globals),
  );
  return exports;
}

module.exports = load;
