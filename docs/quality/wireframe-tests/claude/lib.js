const { chromium } = require('playwright');
const BASE=process.env.BASE||'http://localhost:8765/ui/';
const results=[];
async function run(tests, only){
  const b=await chromium.launch();
  for (const [id,title,spec,fn] of tests){
    if (only && !only.includes(id)) continue;
    const ctx=await b.newContext({viewport:{width:1366,height:768}}); const p=await ctx.newPage();
    const errs=[]; p.on('pageerror',e=>errs.push(e.message));
    const notes=[]; let ok=true, fail='';
    const h={
      p,
      open: async f=>{await p.goto(BASE+f); await p.waitForSelector('.wf'); await p.waitForTimeout(200);},
      rv: async (label,optText)=>{ const s=p.locator('.rv label',{hasText:label}).locator('select'); const v=await s.locator('option',{hasText:optText}).first().getAttribute('value'); await s.selectOption(v); await p.waitForTimeout(250);},
      btn: (name,o={})=>p.getByRole('button',{name, exact:o.exact??false}).first(),
      link: (name)=>p.locator('.app').getByRole('link',{name,exact:false}).first(),
      click: async (name,o)=>{ await h.btn(name,o).click(); await p.waitForTimeout(o?.wait??300);},
      text: async ()=> (await p.locator('.app').innerText()),
      has: async (s,msg)=>{ const t=await h.text(); if(!t.includes(s)) throw new Error((msg||'화면에 없음')+': "'+s+'"'); },
      hasNot: async (s,msg)=>{ const t=await h.text(); if(t.includes(s)) throw new Error((msg||'보이면 안 됨')+': "'+s+'"'); },
      dialog: ()=>p.getByRole('dialog').or(p.getByRole('alertdialog')).first(),
      expect: (c,msg)=>{ if(!c) throw new Error(msg); },
      note: s=>notes.push(s),
      wait: ms=>p.waitForTimeout(ms),
    };
    try { await fn(h); } catch(e){ ok=false; fail=e.message.split('\n')[0]; await p.screenshot({path:process.env.OUT+'/fail_'+id+'.png',fullPage:true}).catch(()=>{}); }
    if (errs.length){ ok=false; fail+=' / JS 오류: '+errs[0]; }
    results.push({id,title,spec,ok,fail,notes});
    console.log((ok?'PASS':'FAIL'),id,title, ok?'':'— '+fail);
    await ctx.close();
  }
  await b.close(); return results;
}
module.exports={run,results};
