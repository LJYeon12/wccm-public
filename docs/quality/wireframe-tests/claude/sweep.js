const { chromium } = require('playwright');
const fs=require('fs'); const path=require('path');
const R=process.argv[2], OUT=process.argv[3];
const files=fs.readdirSync(R).filter(f=>f.endsWith('.dc.html')).sort();
(async()=>{
 const b=await chromium.launch(); const res=[];
 for (const vw of [[1366,768],[1920,1080]]) for (const f of files){
  const ctx=await b.newContext({viewport:{width:vw[0],height:vw[1]}}); const p=await ctx.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.goto((process.env.BASE||'http://localhost:8765/')+f); await p.waitForSelector('.wf',{timeout:15000}).catch(()=>errs.push('no render'));
  await p.waitForTimeout(300);
  const sels=await p.$$('.rv select'); const combos=[['기본','']];
  const info=[];
  for (let i=0;i<sels.length;i++){
    const opts=await sels[i].$$eval('option',os=>os.map(o=>[o.value,o.textContent]));
    const lab=await sels[i].evaluate(s=>s.closest('label')?.childNodes[0]?.textContent.trim()||'');
    for (const [v,t] of opts){ info.push([i,lab,v,t]); }
  }
  const check=async(tag)=>{
    const sw=await p.evaluate(()=>document.documentElement.scrollWidth);
    const txt=await p.evaluate(()=>{const c=document.querySelector('.app')||document.body;return c.innerText});
    const rrn=(txt.match(/\b\d{6}-[1-8]\d{6}\b/g)||[]);
    const holes=(txt.match(/\{\{[^}]*\}\}/g)||[]);
    res.push({vw:vw[0],file:f,state:tag,overflow:sw>vw[0]?sw:0,errors:errs.splice(0),fullRRN:rrn,holes});
  };
  await check('기본');
  for (const [i,lab,v,t] of info){
    await p.goto((process.env.BASE||'http://localhost:8765/')+f); await p.waitForSelector('.wf'); await p.waitForTimeout(150);
    const s=(await p.$$('.rv select'))[i]; if(!s) continue;
    await s.selectOption(v); await p.waitForTimeout(250);
    await check(lab+'='+t);
    if (vw[0]===1366) await p.screenshot({path:path.join(OUT,'shots',`${f.replace('.dc.html','')}_${i}_${v}.png`),fullPage:true});
  }
  await ctx.close();
 }
 fs.writeFileSync(path.join(OUT,'sweep.json'),JSON.stringify(res,null,1));
 const bad=res.filter(r=>r.overflow||r.errors.length||r.fullRRN.length||r.holes.length);
 console.log('checks',res.length,'bad',bad.length); bad.slice(0,40).forEach(r=>console.log(JSON.stringify(r)));
 await b.close();})();
