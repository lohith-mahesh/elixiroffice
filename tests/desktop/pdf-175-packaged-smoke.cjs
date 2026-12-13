// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {launch,editable,stop,root}=require('./harness.cjs');
const {modal,keys,nativeDialogs}=require('./lifecycle.cjs');
const action=require('./file-action.cjs'),choose=require('./save-as-native.cjs').path;
const marker='Synthetic PDF #175 native annotation';
const valid=bytes=>assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
const outputReady=(env,field)=>env.page.waitForFunction(field=>window[field]||EOLocalFailure,field,{timeout:90000});
function ink(pdf,n){
 const image=execFileSync('pdftoppm',['-f',String(n),'-l',String(n),'-singlefile','-r','90','-gray',pdf],{maxBuffer:8*1024*1024});
 const header=/^P5\s+(\d+)\s+(\d+)\s+255\n/.exec(image.subarray(0,100).toString('ascii'));
 assert(header,'Expected a rendered grayscale PGM');
 const width=Number(header[1]),height=Number(header[2]),pixels=image.subarray(header[0].length);
 assert.equal(pixels.length,width*height);
 let left=width,right=0,dark=0;
 for(let k=0;k<pixels.length;k++)if(pixels[k]<110){const x=k%width;left=Math.min(left,x);right=Math.max(right,x);dark++;}
 return {dark,span:right-left+1};
}
async function noOffice(env){
 assert.equal(await env.page.evaluate(()=>typeof EOLocalSession.win.EOWasmConvert),'undefined');
 assert(!env.requests.some(r=>r.url.includes('/wasm-convert/')));
 assert.equal(env.errors.length,0,JSON.stringify(env.errors));
}
(async()=>{
 assert(process.env.EO_PACKAGE_EXECUTABLE,'Use a packaged ElixirOffice test build');
 const source=path.join(root,'fixtures/pdf175-plain.pdf'),protectedFile=path.join(root,'fixtures/pdf175-protected.pdf');
 const original=await fs.readFile(source),encrypted=await fs.readFile(protectedFile);
 const saveAs=path.join(root,'fixtures/pdf175-save-as.pdf'),download=path.join(root,'fixtures/pdf175-download.pdf');
 let env;
 try{
  env=await launch({file:protectedFile,profile:'pdf175-encrypted',onPage:async page=>{
    const f=page.frameLocator('#workspace iframe'), password=f.locator('input[type=password]').first();
    await password.waitFor({state:'visible',timeout:45000});
    const dialog=f.locator('.asc-window.modal').filter({has:f.locator('input[type=password]')});
    await password.fill('synthetic-only');
    await dialog.getByRole('button',{name:/^ok$|^open$/i}).first().click();
  }});await editable(env);
  assert.equal(await env.page.evaluate(()=>EOLocalSession.api.DocumentRenderer.file.pages.length),2);
  assert.equal(await env.page.evaluate(()=>EOLocalSession.controller.canSave()),false);
  assert.deepEqual(await fs.readFile(protectedFile),encrypted);
  await noOffice(env);console.log('PASS packaged encrypted PDF; original unchanged');
  await stop(env);env=null;
  env=await launch({file:source,profile:'pdf175-original'});await editable(env);
  assert.equal(await env.page.evaluate(()=>EOLocalSession.controller.canSave()),true);
  await env.page.evaluate(marker=>{const s=EOLocalSession,c=new s.win.Asc.asc_CCommentDataWord(null);c.asc_putText(marker);c.asc_putUserName('Synthetic author');c.asc_putUserId('local');c.asc_putTime(String(Date.now()));s.api.asc_addComment(c);s.api.CheckChangedDocument()},marker);
  await env.page.waitForFunction(()=>EOLocalSession.controller.isModified());
  await action(env.page,'save');await outputReady(env,'EOLastSave');
  assert.equal(await env.page.evaluate(()=>EOLocalFailure),null);
  const saved=await fs.readFile(source);valid(saved);assert(saved.length>original.length);assert.deepEqual(saved.subarray(0,original.length),original);console.log('PASS native File > Save');

  await env.page.evaluate(()=>{window.EOLastSave=null;});
  await action(env.page,'save-as','pdf');await choose(env,saveAs);await outputReady(env,'EOLastSave');
  assert.equal(await env.page.evaluate(()=>EOLocalFailure),null);valid(await fs.readFile(saveAs));assert.deepEqual(await fs.readFile(source),saved);console.log('PASS native File > Save As PDF');

  await env.page.evaluate(()=>{window.EOLastPdf=null;const s=EOLocalSession,w=s.win,left=w.PDFE.getController('LeftMenu');left._saveAsFormat(left.leftMenu.menuFile,w.Asc.c_oAscFileType.PDF,'.pdf');});
  // PDF Download displays the native copy-loss warning before choosing the path.
  const warning=await modal(env);keys(env,'save',undefined,{window:warning});
  for(let n=0;n<100&&nativeDialogs(env).includes(warning);n++)await new Promise(r=>setTimeout(r,50));
  assert(!nativeDialogs(env).includes(warning),'The warning must close before selecting a destination');
  await choose(env,download);await outputReady(env,'EOLastPdf');
  const result=await env.page.evaluate(()=>({error:EOLocalFailure,output:EOLastPdf}));
  assert.equal(result.error,null);assert.equal(result.output?.name,path.basename(download),JSON.stringify(result));
  valid(await fs.readFile(download));console.log('PASS PDF Download as through the native warning and destination chooser');

  const printDir=process.env.EO_PDF175_PRINT_DIR;
  assert(printDir,'Use the isolated virtual PDF printer on the QA runner');
  assert.match(execFileSync('lpstat',['-d'],{encoding:'utf8'}),/^system default destination: EO175_PDF\s*$/);
  assert(execFileSync('lpstat',['-v','EO175_PDF'],{encoding:'utf8'}).trim().endsWith('cups-pdf:/'));
  const beforePrint=new Set(await fs.readdir(printDir));
  await env.page.evaluate(()=>{window.EOLastPdf=null;});
  await action(env.page,'print');const printDialog=await modal(env);
  keys(env,'return',undefined,{window:printDialog});
  await outputReady(env,'EOLastPdf');
  const printResult=await env.page.evaluate(()=>({error:EOLocalFailure,output:EOLastPdf}));
  assert.equal(printResult.error,null);assert.equal(printResult.output?.printed,true,JSON.stringify(printResult));
  let printed;
  for(let n=0;n<100;n++){
   const names=(await fs.readdir(printDir)).filter(f=>!beforePrint.has(f)&&f.toLowerCase().endsWith('.pdf'));
   if(names.length===1){const candidate=path.join(printDir,names[0]);try{if(/Pages:\s+2\s*$/m.test(execFileSync('pdfinfo',[candidate],{encoding:'utf8',stdio:['ignore','pipe','ignore']}))){printed=candidate;break;}}catch{}}
   await new Promise(r=>setTimeout(r,100));
  }
  assert(printed,'Native Print should produce a two-page file in the isolated virtual queue');
  assert.match(execFileSync('pdftotext',[printed,'-'],{encoding:'utf8'}),/Synthetic PDF 175: page 2/);
  // The annotated page may be flattened by the printer. Inspect the rendered
  // output so losing extractable text is not mistaken for a blank first page.
  for(const n of [1,2]){
   const pixels=ink(printed,n);
   console.log('Printed page',n,'rendered pixels',JSON.stringify(pixels));
   assert(pixels.dark>=120&&pixels.span>=65,'Printed page '+n+' lacks the expected visible content');
  }
  console.log('PASS native Print to virtual CUPS-PDF queue; both pages rendered; no physical print');
  await noOffice(env);await stop(env);env=null;
  for(const [name,file] of [['saved copy',saveAs],['downloaded copy',download]]){
    env=await launch({file,profile:'pdf175-reopen-'+name.replace(' ','-')});await editable(env);
    assert(await env.page.evaluate(m=>EOLocalSession.api.getPDFDoc().annots.some(a=>a.GetContents()===m),marker));
    await noOffice(env);await stop(env);env=null;console.log('PASS annotation persisted in '+name);
  }

 }finally{if(env)await stop(env);}
})().catch(error=>{console.error(error);process.exitCode=1;});
