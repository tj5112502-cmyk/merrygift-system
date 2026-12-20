export const todayCSS=`
.today-heading,.today-shortcuts{display:flex;align-items:center;flex-wrap:wrap;gap:8px 20px}
.today-heading{justify-content:space-between;gap:6px 12px;margin-bottom:20px}
.today-heading h1{margin:0}
.today-heading span,.day-value span,.day-value small,.today-action small{color:var(--text-2)}
.today-actions,.today-shops{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,134px),1fr))}
.today-stock-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.today-stock-top h2{margin:0}
.today-stock-top a{min-height:44px;display:inline-flex;align-items:center}
.today-action.is-clear b{color:var(--text-2);font-weight:510}
.today-action{display:grid;gap:9px;grid-template-rows:auto 1fr auto;padding:16px;border-radius:var(--r-card);box-shadow:var(--sh-card);background:var(--surface);color:var(--text);min-width:0}
.today-action>span{display:flex;align-items:flex-start;gap:8px;justify-content:space-between;color:var(--text-body);font-weight:550}
.today-action i{font-style:normal;color:var(--text-2)}
.today-action b,.day-value b{font-variant-numeric:tabular-nums;font-weight:640;line-height:1.25;letter-spacing:-.02em}
.today-action b{align-self:end;font-size:29px}
.today-action small,.day-value small{font-size:12px;line-height:1.4}
.today-action:hover,.day-value:hover{background:var(--hover);text-decoration:none;color:var(--accent-link)}
.today-action:hover i,.today-action:focus-visible i{color:var(--accent-link)}
.today-shortcuts{margin-block:12px 18px}
.today-shortcuts a{display:inline-flex;align-items:center;min-height:36px}
.today-shops{grid-template-columns:repeat(auto-fit,minmax(min(100%,376px),1fr))}
.today-shops .shop-glance{margin:0}
.shop-values{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:10px;margin-bottom:12px}
.day-value{display:grid;justify-items:start;align-items:end;gap:4px;color:var(--text);border-radius:var(--r-chip);min-width:0;overflow-wrap:anywhere}
.day-value>a{display:grid;gap:5px;color:inherit}
.day-value>a:hover{text-decoration:none;color:var(--accent-link)}
.day-value small a{display:inline-flex;align-items:center}
@media(max-width:680px){.day-value small{min-height:44px;display:flex;align-items:center}.day-value small a{min-height:44px}}
.day-value b{font-size:clamp(18px,1.6vw,24px)}
.today-line{color:var(--accent);width:min(100%,145px);height:36px;display:block;margin:4px 0}
.day-value:first-child .today-line{color:var(--ok)}
.today-desk>.meta{margin:10px 2px 20px}
.today-stock .num{text-align:right;font-variant-numeric:tabular-nums}
.today-stock a{overflow-wrap:anywhere}
@media(min-width:681px) and (max-width:1320px){
  .today-actions:has(>:nth-child(7)){grid-template-columns:repeat(12,minmax(0,1fr))}
  .today-actions:has(>:nth-child(7))>*{grid-column:span 3}
  .today-actions:has(>:nth-child(7))>:nth-child(n+5){grid-column:span 4}
}
@media(max-width:680px){
  .today-actions{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .today-action{gap:4px;padding:12px;line-height:1.35}
  .today-action:last-child:nth-child(odd){grid-column:1/-1;grid-template:1fr auto / 1fr auto;align-items:center}
  .today-action:last-child:nth-child(odd) i{display:none}
  .today-action:last-child:nth-child(odd) b{grid-column:2;grid-row:1/3;align-self:center}
  .today-action b{font-size:24px}
  .today-heading{margin-bottom:14px}
  .today-shortcuts{gap:0 14px;margin:8px 0}
  .today-shortcuts a,.today-stock a{display:inline-flex;align-items:center;min-height:44px}
  .today-desk .shop-glance{padding:15px}
}
`;
