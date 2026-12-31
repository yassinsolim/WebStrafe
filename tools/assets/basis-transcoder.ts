/**
 * writes public/basis from three's basis transcoder, without `new Function`.
 *
 *   npx tsx tools/assets/basis-transcoder.ts
 *
 * emscripten's embind builds its call wrappers from source strings. the
 * production csp (server/index.ts) has no 'unsafe-eval', so that throws inside
 * the transcoder worker and every ktx2 texture waits forever. this swaps the
 * two places that do it for plain closures with the same behaviour. run it again
 * after updating three; it stops if the code it replaces has changed.
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const THREE_BASIS_DIR = path.join(ROOT, 'node_modules/three/examples/jsm/libs/basis');
export const PUBLIC_BASIS_DIR = path.join(ROOT, 'public/basis');

const INVOKER = `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc,isAsync){
var argCount=argTypes.length;
if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;
var needsDestructorStack=usesDestructorStack(argTypes);
var returns=argTypes[0].name!=="void";
return createNamedFunction(humanName,function(...args){
if(args.length!==argCount-2){throwBindingError(\`function \${humanName} called with \${args.length} arguments, expected \${argCount-2}\`)}
var destructors=needsDestructorStack?[]:null;
var wired=[cppTargetFunc];
if(isClassMethodFunc){wired.push(argTypes[1]["toWireType"](destructors,this))}
for(var i=2;i<argCount;++i){wired.push(argTypes[i]["toWireType"](destructors,args[i-2]))}
var rv=cppInvokerFunc(...wired);
if(needsDestructorStack){runDestructors(destructors)}
else{for(var i=isClassMethodFunc?1:2;i<argCount;++i){if(argTypes[i].destructorFunction!==null){argTypes[i].destructorFunction(wired[isClassMethodFunc?i:i-1])}}}
if(returns){return argTypes[0]["fromWireType"](rv)}
})}
`;

const METHOD_CALLER = `var __emval_get_method_caller=(argCount,argTypes,kind)=>{
var types=emval_lookupTypes(argCount,argTypes);
var retType=types.shift();
var invokerFunction=function(obj,func,destructorsRef,args){
var offset=0;
var values=types.map(type=>{var value=type.readValueFromPointer(args+offset);offset+=type["argPackAdvance"];return value});
var rv=kind===1?new func(...values):kind===0?func.call(obj,...values):func.call(...values);
if(!retType.isVoid){return emval_returnValue(retType,destructorsRef,rv)}
};
return emval_addMethodCaller(createNamedFunction(\`methodCaller<(\${types.map(t=>t.name).join(", ")}) => \${retType.name}>\`,invokerFunction))};
`;

/** replaces everything from `start` up to (not including) `end` */
function replaceSpan(source: string, start: string, end: string, replacement: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0 || source.indexOf(start, from + 1) >= 0) {
    throw new Error(`basis transcoder changed: cannot find "${start}" once, followed by "${end}"`);
  }
  return source.slice(0, from) + replacement + source.slice(to);
}

export function withoutDynamicCode(source: string): string {
  let out = source.replace(/\r\n/g, '\n');
  out = replaceSpan(out, 'function newFunc(', 'var __embind_register_class_constructor', INVOKER);
  out = replaceSpan(out, 'var __emval_get_method_caller', 'var __emval_get_module_property', METHOD_CALLER);
  if (/\bnewFunc\b|\bnew Function\b|\bFunction\(|\beval\(/.test(out)) {
    throw new Error('basis transcoder still builds code from strings');
  }
  return out;
}

async function main(): Promise<void> {
  await mkdir(PUBLIC_BASIS_DIR, { recursive: true });
  const source = await readFile(path.join(THREE_BASIS_DIR, 'basis_transcoder.js'), 'utf8');
  await writeFile(path.join(PUBLIC_BASIS_DIR, 'basis_transcoder.js'), withoutDynamicCode(source));
  await copyFile(
    path.join(THREE_BASIS_DIR, 'basis_transcoder.wasm'),
    path.join(PUBLIC_BASIS_DIR, 'basis_transcoder.wasm'),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
