/** Reuse the stock durable signed-record path in a temporary module; substitute only the record codec. */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Identity} from '../packages/core/src/index.js';
import type {LiveCustody} from './dec026-two-origin-live-custody.js';
import type {selectorCodec} from './dec026-selector-format.js';
type Codec=ReturnType<typeof selectorCodec>['codec'];
export async function selectorCustody(directory:string,identities:Identity[],codec:Codec){
  const stock=resolve('scripts/dec026-two-origin-live-custody.ts'),scratch=mkdtempSync(join(tmpdir(),'res-selector-codec-'));
  let source=readFileSync(stock,'utf8');
  function replace(original:string,next:string){assert.equal(source.split(original).length,2);source=source.replace(original,next);}
  replace('export function openLiveCustody(directory:string, identities:Identity[]) {','export function openLiveCustody(directory:string, identities:Identity[], selectorCodec:unknown) {');
  replace('const epoch=randomBytes(8), codec=fixtureOriginBatches(2,{keys,epoch});','const codec=selectorCodec as ReturnType<typeof fixtureOriginBatches>;');
  replace("import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';","import type { fixtureOriginBatches } from './dec026-feed-origin-batch.js';");
  const file=join(scratch,'custody.mts');
  try{
    writeFileSync(file,source,{mode:0o600});
    const module=await import(pathToFileURL(file).href) as {openLiveCustody:(d:string,ids:Identity[],c:Codec)=>LiveCustody};
    const custody=module.openLiveCustody(directory,identities,codec);
    return {...custody,waitFor:():Promise<void>=>{throw Error('a selector is not an exact request/custody binding');}};
  }finally{rmSync(scratch,{recursive:true,force:true});}
}
