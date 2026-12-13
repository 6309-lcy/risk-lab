'use strict';
const $ = id => document.getElementById(id);
const blue = '#1750df', grey = '#8398b6', red = '#d94a32', green = '#07877b';
const pct = v => `${v.toFixed(2)}%`;
const money = v => `$${v.toFixed(2)}m`;
const pvalue = p => p < .001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`;
const year = s => s.slice(0, 4);
const month = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', {month:'short', year:'2-digit', timeZone:'UTC'});
const charts = new Map();
const state = {level:'95', period:'recent', asset:'BTC', path:'dd'};
const price = v => v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const day = s => new Date(s+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
let download;

function group(key) {
  for (const b of $(key).children) {
    b.setAttribute('aria-pressed', state[key] === b.value);
    b.onclick = () => { state[key] = b.value; render(); };
  }
}
function stats(id, items) {
  $(id).innerHTML = items.map(([name, value, note, color='']) =>
    `<div class="stat"><span>${name}</span><strong class="${color}">${value}</strong><small>${note}</small></div>`).join('');
}
function key(id, items) {
  $(id + '-key').innerHTML = items.map(([label, c, shape='']) =>
    `<span><i style="--c:${c}" class="${shape}"></i>${label}</span>`).join('');
}
function table(id, labels, rows, selected='') {
  $(id).innerHTML = `<div class="scroll"><table><thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead><tbody>` +
    rows.map(row=>`<tr class="${row[0] === selected ? 'selected' : ''}">${row.map(x=>`<td>${x}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
}
function finding(title, text) {
  return `<div class="finding"><b>${title}</b><p>${text}</p></div>`;
}
function series(name, data, color, options={}) {
  return {name, data, type:'line', lineStyle:{width:2}, showSymbol:false, color, ...options};
}
function chart(id, x, lines, format, tick, yAxis={}) {
  if (!charts.has(id)) charts.set(id, echarts.init($(id)));
  const base = {fontSize:11, fontFamily:'Mono, monospace', color:'#55657d', hideOverlap:true};
  charts.get(id).setOption({
    animation:false, textStyle:{fontFamily:'Plex, sans-serif'},
    grid:{top:15,right:15,left:53,bottom:33},
    tooltip:{trigger:'axis',confine:true,valueFormatter:v=>v == null || v==='-' ? '' : format(+v),
      textStyle:{fontSize:12},axisPointer:{lineStyle:{color:grey}}},
    xAxis:{type:'category',data:x,boundaryGap:true,axisTick:{show:false},axisLine:{lineStyle:{color:'#ced7e4'}},
      axisLabel:{...base,formatter:tick,margin:11,interval:Math.max(0,Math.ceil(x.length / ($(id).clientWidth < 480 ? 5 : 8))-1)}},
    yAxis:{type:'value',axisLabel:{...base,formatter:v=>format(+v,true)},splitNumber:5,
      splitLine:{lineStyle:{color:'#e4eaf2',type:'dashed'}},...yAxis}, series:lines
  }, true);
}
function check(name, p, description, test) {
  const reject = p < .05;
  return `<div class="check"><div class="rule">${name}<span class="${reject?'red':'green'}">${reject?'Rejected':'Not rejected'}</span></div><p>${description}</p><small>${test} &middot; ${pvalue(p)}</small></div>`;
}
const percent = (v, axis) => axis ? `${+v.toFixed(2)}%` : pct(v);
const millions = (v, axis) => axis ? `$${+v.toFixed(1)}m` : money(v);
function tails() {
  group('level'); group('period'); group('path');
  const e = sample.equity, name = $('model').value, level = state.level;
  const m = e.models[name][level], r = m.report, target = 100 - level;
  const dates = e.dates.slice(250), loss = e.loss.slice(250), hits = new Set(m.exceptions);
  const d = e.drawdown;
  $('equity-date').textContent = `Close ${day(dates.at(-1))} · ${price(e.close)} · Return ${pct(-loss.at(-1))}`;
  stats('tail-kpi', [
    [`Next session · ${level}% VaR`, pct(m.nextVar), 'Estimated loss threshold', 'blue'],
    ['Expected shortfall', pct(m.nextES), `Mean loss in worst ${target}%`],
    ['Breach rate', pct(r.rate), `${r.hits} of ${r.days.toLocaleString('en-US')} days`],
    ['After a breach', `${r.repeat.toFixed(1)}%`, `${r.pairs} consecutive pairs`, r.independence<.05?'red':'']
  ]);
  const crisis = state.period==='crisis';
  const a = crisis ? dates.findIndex(s=>year(s)==='2007') : state.period==='recent' ? dates.length-252 : 0;
  const b = crisis ? dates.findIndex(s=>year(s)==='2010') : dates.length;
  const actual = loss.slice(a,b);
  key('loss', [['Daily loss',grey], [`${level}% VaR`,blue],['Breach',red,'dot']]);
  chart('loss',dates.slice(a,b),[
    series('Daily loss',actual,grey,{lineStyle:{width:1},z:1}),
    series('VaR',m.threshold.slice(a,b),blue,{z:3}),
    series('Breach',actual.map((v,i)=>hits.has(i+a)?v:null),red,{type:'scatter',symbolSize:state.period==='full'?4:7,z:5})
  ],percent,state.period==='full'?year:month);
  $('checks').innerHTML = `<h2>Backtest results <small>${year(dates[0])} to ${year(dates.at(-1))}</small></h2>` +
    check('Breach frequency', r.kupiec, `Losses exceeded the daily limit ${pct(r.rate)} of the time. The model targets ${target}%.`, 'Kupiec') +
    check('Independence', r.independence, `Of ${r.prev} breaches, ${r.pairs} were followed by another on the next trading day.`, 'Christoffersen') +
    finding('Risk assessment',r.independence<.05 ? `The next-day breach rate was ${(r.repeat/target).toFixed(1)} times the target. ${r.kupiec<.05?'The overall count also missed the target.':'The overall count alone missed this clustering.'}` :
      r.kupiec<.05 ? `The model missed its ${target}% frequency target. The sample gives weaker evidence of next-day clustering.` :
      'Neither test rejected this model at 5%. Both tests ignore the size of the loss beyond the limit.');
  const h = e.histogram, tail = e.tail[level];
  key('hist',[['Daily counts (log scale)',blue,'bar'],['Matched normal',green]]);
  chart('hist',h.x.map(v=>`${v.toFixed(3)}%`),[
    series('Observed',h.observed.map(n=>n||null),blue,{type:'bar',barWidth:'92%'}),
    series('Normal',h.normal.map(n=>n>=.1?n:null),green,{lineStyle:{width:2.4}})
  ],(v,axis)=>axis?String(v):v.toFixed(2),v=>`${Math.round(parseFloat(v))}%`,{type:'log',min:.1,max:1000});
  $('tail-note').textContent = `Since ${year(e.dates[0])}, losses in the worst ${target}% of sessions averaged ${pct(tail.es)}, ${tail.ratio.toFixed(2)} times the normal estimate of ${pct(tail.normal)}.`;
  if (state.path==='dd') {
    key('dd',[['Daily drawdown',blue],['Trough',red,'dot']]);
    chart('dd',e.dates,[series('Drawdown',e.dd,blue,{lineStyle:{width:1.4},areaStyle:{opacity:.14}}),
      series('Trough',e.dates.map((s,i)=>s===d.trough?e.dd[i]:null),red,{type:'scatter',symbolSize:8})],percent,year,{max:0});
  } else {
    let value = 100, peak = 100;
    const path = e.loss.map(loss=>value *= 1 - loss/100);
    key('dd',[['Growth of $100',blue],['Running peak',green]]);
    chart('dd',e.dates,[series('Index',path,blue,{lineStyle:{width:1.3}}),
      series('Peak',path.map(p=>peak=Math.max(peak,p)),green)],(v,axis)=>`$${v.toFixed(axis?0:2)}`,year);
  }
  $('dd-note').textContent = `Current drawdown: ${pct(e.dd.at(-1))}. The largest decline was ${pct(d.depth)} from ${day(d.peak)} to ${day(d.trough)}. ${d.recovery?'Recovery: '+day(d.recovery)+'.':'Recovery is pending.'}`;
  const years = [...new Set(dates.map(year))].slice(1);
  const rates = Object.entries(e.models).map(([n,models],j)=>{
    const flags = new Set(models[level].exceptions);
    return series(n,years.map(y=>100*dates.filter((s,i)=>year(s)===y && flags.has(i)).length/dates.filter(s=>year(s)===y).length),[blue,green][j],{type:'bar'});
  });
  key('annual',[['Historical',blue,'bar'],['EWMA',green,'bar'],['Target',red]]);
  chart('annual',years,[...rates,series('Target',years.map(()=>target),red,{lineStyle:{type:'dashed'}})],percent,year);
  const rows = m.exceptions.slice().sort((i,j)=>loss[j]-loss[i]).slice(0,6);
  table('breaches',['Session','Loss','VaR','Next breach?'],rows.map(i=>[dates[i],pct(loss[i]),pct(m.threshold[i]),i+1>=dates.length?'N/A':hits.has(i+1)?'Yes':'No']));
  download = ['sp500-'+name+'-'+level, ['date','loss_pct','VaR_pct','ES_pct','breach','drawdown_pct'],
    dates.map((s,i)=>[s,loss[i],m.threshold[i],m.es[i],+hits.has(i),e.dd[i+250]])];
}

function limits() {
  group('asset');
  const data = sample[state.asset], name = $('forecast').value, m = data.models[name];
  const budget = +$('budget').value, band = +$('band').value, outage = $('outage').value;
  const rows = replay(data,name,budget,band,outage);
  $('crypto-date').textContent = `${state.asset} close ${day(data.dates.at(-1))} UTC · $${price(data.close)}`;
  const nextLimit = Math.min(30, budget * 100 / m.nextES);
  const count = k => rows.filter(r=>r[k]>budget+1e-10).length;
  const avg = k => rows.reduce((v,r)=>v+r[k],0)/rows.length;
  const worst = rows.slice().sort((a,b)=>b.loss-a.loss);
  stats('crypto-kpi', [
    ['Next daily target',money(nextLimit), `${day(data.nextDate)} UTC`, 'blue'],
    ['Expected shortfall',pct(m.nextES), '97.5% daily loss tail'],
    ['Losses over budget',`${count('loss')} days`, `Fixed $30m: ${count('fixedLoss')} days`],
    ['Largest loss',money(worst[0].loss),worst[0].date, 'red']
  ]);
  const drill = outage !== 'normal';
  const view = drill ? rows.slice(-23) : rows;
  key('exposure', [['Held',blue],['Daily target',grey],['EWMA reset',green]]);
  chart('exposure',view.map(r=>r.date),[
    series('Held',view.map(r=>r.held), blue,{step:'end',z:4}),
    series('Target',view.map(r=>r.limit),grey,{lineStyle:{width:1.5,type:'dashed'}}),
    series('EWMA reset',view.map(r=>r.ewma),green,{lineStyle:{width:1,opacity:.8}})
  ],millions,drill?v=>v.slice(5):month,{min:0,max:30});
  $('policy').textContent = `For ${day(data.nextDate)}, ${name} estimates ${pct(m.nextSigma)} volatility. Dividing the ${money(budget)} budget by ${pct(m.nextES)} expected shortfall gives a target of ${money(nextLimit)} after the $30m cap. The band controls when exposure changes.`;
  const gap = rows.filter(r=>r.feed!=='normal');
  $('limit-note').innerHTML = drill ? finding('Simulated signal outage',
    `${gap[0].date} to ${gap.at(-1).date}: the desk ${outage==='suspend'?'went flat':'held its last position'}. Net loss: ${money(gap.reduce((sum,r)=>sum+r.loss,0))}. The target line assumes an uninterrupted feed.`) :
    finding('Last 365 days',`Estimated tail risk exceeded the budget on ${count('risk')} days. Actual losses exceeded it on ${count('loss')} days. A position limit cannot prevent sudden jumps.`);
  key('pnl', [['Daily loss',grey,'bar'],['Over budget',red,'bar'],['Budget',blue]]);
  chart('pnl',data.dates,[
    series('Loss',rows.map(r=>({value:r.loss,itemStyle:{color:r.loss>budget?red:grey}})),grey,{type:'bar',barMinWidth:1}),
    series('Budget',rows.map(()=>budget),blue,{lineStyle:{type:'dashed',width:1.5}})
  ],millions,month);
  table('comparison',['Policy','Mean size','Days over'],[
    ['Fixed','$30.00m',count('fixedLoss')],['EWMA daily',money(avg('ewma')),count('ewmaLoss')],
    [name+' policy',money(avg('held')),count('loss')]
  ], name+' policy');
  $('exceptions').textContent = m.hits ? `The ${name} model had ${m.hits} breaches of 97.5% VaR. On those days, actual losses averaged ${pct(m.realizedTail)} against ${pct(m.predictedTail)} expected shortfall. These are per-unit losses before sizing.` : 'No VaR breaches occurred in this period.';
  key('vol', [['Realized',grey],[name,blue],...(name==='GARCH'?[]:[['GARCH',green]])]);
  chart('vol',data.dates,[series('Realized',data.realized,grey,{lineStyle:{width:1}}),
    ...(name==='GARCH'?[]:[series('GARCH',data.models.GARCH.sigma,green,{lineStyle:{width:1.3}})]),
    series(name,m.sigma,blue)],percent,month);
  const ranked = Object.entries(data.models).sort((a,b)=>a[1].replay-b[1].replay);
  table('scores',['Model','Earlier period','Replay year'],ranked.map(([n,v])=>[n,v.dev.toFixed(4),v.replay.toFixed(4)]),name);
  const bestDev = ranked.slice().sort((a,b)=>a[1].dev-b[1].dev)[0][0];
  $('forecast-note').textContent = `${bestDev} led in the earlier period. ${ranked[0][0]} had the lowest replay error. Picking a model after seeing the replay would give it an unfair advantage.`;
  table('review',['Date','Return','Exposure','Forecast ES','Loss','Over budget'],worst.slice(0,5).map(r=>
    [r.date,pct(r.returnPct),money(r.held),money(r.risk),money(r.loss),money(Math.max(0,r.loss-budget))]));
  download = [[state.asset,name,budget+'m',band,outage].join('-'),
    ['date','target_usdm','held_usdm','loss_usdm','forecast_es_usdm','fixed_loss_usdm','ewma_loss_usdm','ewma_held_usdm','sigma_pct','realized_vol_pct','var_pct','es_pct','return_pct','feed'],
    rows.map(r=>Object.values(r))];
}

const notes = {
  tails:`<h3>How often should a model miss?</h3>
    <p>Value at risk (VaR) is a loss threshold. At 95% confidence the model expects a larger loss on about one day in 20. Loss equals the negative daily price return. Negative losses are gains.</p>
    <p>Historical VaR uses the nearest-rank quantile of the previous 250 losses. EWMA uses an exponentially weighted moving average of squared returns, with 94% weight on the previous variance estimate, zero mean and a normal distribution.</p>
    <h3>Frequency and independence</h3>
    <p>Both forecasts start after 250 days. The Kupiec test checks the overall rate. The Christoffersen independence test checks whether yesterday's breach changes the chance of a breach today. Each rejects at p &lt; 0.05. A large p-value leaves the question open.</p>
    <h3>How bad are the biggest losses?</h3>
    <p>Expected shortfall (ES) averages losses at or beyond the sample quantile. The 99% ratio compares this average to a normal distribution with the same mean and sample volatility. The histogram uses 0.25 percentage point bins.</p>
    <p>The price index excludes dividends. The analysis covers ${sample.equity.dates.length.toLocaleString('en-US')} daily returns through ${day(sample.equity.dates.at(-1))}. Next-session estimates use all completed observations available to the selected model.</p>`,
  limits:`<h3>How much can the desk hold?</h3>
    <p>Each UTC day, estimated 97.5% expected shortfall (ES) sets a target for a hypothetical long position. ES estimates the average loss beyond value at risk (VaR). Exposure stays fixed until the target changes by at least the band relative to the last position. The outage drill affects the selected policy only. It assumes the signal recovers with complete history.</p>
    <h3>How good were the forecasts?</h3>
    <p>Realized variance sums squared five-minute log returns. RV30 averages 30 days. EWMA weights recent squared daily returns more heavily. GARCH estimates volatility persistence. HAR combines 1, 7 and 30-day variance measures. HARQ also models measurement noise via realized quarticity.</p>
    <p>Regression and GARCH models refit every 30 days using prior observations. QLIKE measures variance forecast error: realized divided by forecast, minus the log of that ratio, minus one. The earlier period starts in January 2023. The latest 365 complete UTC days form the replay. ETH uses the same rules as BTC.</p>
    <p>Filtered historical simulation rescales the worst 10 of the previous 365 standardized daily losses by forecast volatility. EWMA uses a normal tail. The replay assumes frictionless daily resizing, no fees, and one USDT per dollar.</p>
    <p>Five-minute price history starts in January 2022. Missing intervals use the last traded price: ${sample.BTC.missing} BTC bars and ${sample.ETH.missing} ETH bars. The outage drill starts 14 days from the end of the replay.</p>`
};
function render() {
  const id = location.hash==='#limits' ? 'limits' : 'tails';
  for (const link of document.querySelectorAll('nav a')) {
    const active = link.hash==='#'+id;
    if (active) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    $(link.hash.slice(1)).hidden = !active;
  }
  $('notes').innerHTML = notes[id];
  document.title = `${$(id).querySelector('h1').textContent} | Risk Lab`;
  if (id==='limits') limits(); else tails();
  for (const [key, c] of charts) if ($(key).clientWidth) c.resize();
}
$('method').onclick = () => $('method-title').closest('dialog').showModal();
$('export').onclick = () => {
  const [name, header, rows] = download;
  const csv = [header,...rows].map(r=>r.join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
  link.download = name+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
document.querySelectorAll('select').forEach(el=>el.onchange=render);
window.onhashchange = () => {render(); window.scrollTo(0,0);};
let timer;
window.onresize = () => {clearTimeout(timer);timer=setTimeout(render,100);};
lucide.createIcons();
$('updated').textContent = `Updated ${sample.updated}`;
if (Date.now() - Date.parse(sample.updated.replace(' ', 'T').replace(' UTC', 'Z')) > 36 * 3600000) {
  $('updated').classList.add('red');
  $('updated').textContent = `Refresh overdue · Last update ${sample.updated}`;
}
render();
