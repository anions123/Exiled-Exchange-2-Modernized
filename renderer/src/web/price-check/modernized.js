import { h, defineComponent, ref, watch, onMounted, onBeforeUnmount } from "vue";
import { tryParseTranslation } from "@/parser/stat-translations";
import { parseAffixStrings } from "@/parser/Parser";
import { ITEM_BY_TRANSLATED, ITEM_BY_REF } from "@/assets/data";
import { filterPseudo } from "./filters/pseudo";
// Exiled Exchange 2, local presentation layer. Vue's render helpers are
// supplied by the existing renderer. No network or clipboard access here.
function summarizeOffers(rows) {
  const priced = (rows || []).filter(r => r && !r.gone && !r.isMine &&
    Number.isFinite(r.priceAmount) && r.priceAmount > 0 && r.priceCurrency &&
    r.priceCurrency !== 'no price');
  if (!priced.length) return null;
  const unit = priced[0].normalizedPriceCurrency?.id;
  const normalized = unit && priced.every(r => r.normalizedPriceCurrency?.id === unit &&
    Number.isFinite(r.panelValue) && r.panelValue > 0);
  // If exchange rates are missing, never compare raw numbers across currencies.
  const currency = normalized ? unit : priced[0].priceCurrency;
  const amounts = (normalized ? priced.map(r => r.panelValue) :
    priced.filter(r => r.priceCurrency === currency).map(r => r.priceAmount))
    .sort((a,b) => a-b);
  const mid = Math.floor(amounts.length/2);
  return {currency, low:amounts[0], count:amounts.length,
    median: amounts.length % 2 ? amounts[mid] : (amounts[mid-1]+amounts[mid])/2};
}

// Comparison cards use the item already decoded for the native hover tooltip.
// Snapshots remain stable when the result list is cleared or h-searched.
// Only open the official browser page. No session cookies or travel tokens
// are consumed, and the player confirms travel on the official website.
function localTradeSearchUrl(league,queryId) {
  if(typeof league!=='string'||!league.trim()||typeof queryId!=='string'||! /^[A-Za-z0-9]+$/.test(queryId))return null;
  return 'https://www.pathofexile.com/trade2/search/poe2/'+encodeURIComponent(league)+'/'+encodeURIComponent(queryId);
}
function localPinTradeUrl(row) {
  if(row.gone||row.isMine||typeof row.localTradeUrl!=='string')return null;
  try {
    const url=new URL(row.localTradeUrl);
    if(url.origin==='https://www.pathofexile.com'&&!url.username&&!url.password&&!url.search&&!url.hash&&
       /^\/trade2\/search\/poe2\/[^/]+\/[A-Za-z0-9]+$/.test(url.pathname))return url.href;
  }catch{}
  return null;
}
const localPins = ref([]);
let localPinZ = 0;
function localPinPrice(row) {
  if (!Number.isFinite(row.priceAmount)||row.priceAmount<=0||!row.priceCurrency||row.priceCurrency==='no price') return 'Price unavailable';
  const currency = ({divine:'divine',exalted:'exalted',chaos:'chaos'})[row.priceCurrency] || row.priceCurrency;
  const converted = row.normalizedPrice && row.normalizedPriceCurrency?.id && row.normalizedPriceCurrency.id!==row.priceCurrency && row.priceCurrency!=='divine';
  return row.priceAmount+' '+currency+(converted?' ('+row.normalizedPrice+' '+(row.normalizedPriceCurrency.abbrev||row.normalizedPriceCurrency.id)+')':'');
}
function localPinClamp(x,y,w,h,viewportWidth=window.innerWidth,viewportHeight=window.innerHeight) {
  return {x:Math.max(0,Math.min(x,viewportWidth-w)),y:Math.max(0,Math.min(y,viewportHeight-h))};
}
function localTranslate(x,y) {return `translate3d(${x}px,${y}px,0)`;}
// Render at most one transform per display frame, not once for every mouse event.
function localFrameWriter(write) {
  let frame=null; let pending=null;
  const flush=()=>{
    if(frame!==null){window.cancelAnimationFrame(frame);frame=null;}
    if(pending!==null){const value=pending;pending=null;write(value);}
  };
  return {
    queue(value){pending=value;if(frame===null)frame=window.requestAnimationFrame(()=>{frame=null;flush();});},
    flush,
    cancel(){if(frame!==null)window.cancelAnimationFrame(frame);frame=null;pending=null;}
  };
}
function localPinRaise(pin) {pin.z=++localPinZ;}
function localPinListing(row,event) {
  if (!row?.displayItem) return;
  event?.stopPropagation?.();
  const tip=event?.currentTarget?._tippy;
  const hoverTop=tip?.state?.isVisible?tip.popper?.getBoundingClientRect?.().top:undefined;
  tip?.hide?.();
  const id = row.id || JSON.stringify([row.accountName,row.priceAmount,row.priceCurrency,row.displayItem]);
  const existing = localPins.value.find(pin=>pin.id===id);
  if(existing){localPinRaise(existing);return;}
  const width=Math.min(370,window.innerWidth);
  const panel=document.querySelector('#price-window')?.getBoundingClientRect?.();
  const rect=event?.currentTarget?.getBoundingClientRect?.();
  const right=panel ? window.innerWidth-panel.right : window.innerWidth/2;
  const left=panel?.left || 0;
  const side=right>=left?1:-1;
  const index=localPins.value.length;
  const base=panel?(side===1?panel.right+10:panel.left-width-10):20;
  const step=side*(width+12)*index;
  const proposedX=base+step;
  const fits=proposedX>=0&&proposedX+width<=window.innerWidth;
  // The actual card height varies a lot. Clamp it once it is mounted (while
  // still hidden), instead of guessing its height and jumping on first drag.
  const position=localPinClamp(fits?proposedX:base+side*22*index,(hoverTop??rect?.top??30)+(fits?0:26*index),width,0);
  const snapshot=JSON.parse(JSON.stringify(row));
  localPins.value.push({id,result:snapshot,...position,z:++localPinZ,ready:false});
}
function localUnpin(id) {localPins.value=localPins.value.filter(pin=>pin.id!==id);}

const localPinnedCards = defineComponent({
  props:['preview'],
  setup(props) {
    let active=null;
    let observer=null;
    const cards=new Map();
    const writer=localFrameWriter(position=>{
      if(!active)return;
      active.position=position;
      active.card.style.transform=localTranslate(position.x,position.y);
    });
    const fit=(pin,card)=>{
      if(!card)return;
      const rect=card.getBoundingClientRect();
      Object.assign(pin,localPinClamp(pin.x,pin.y,rect.width,rect.height));
      card.style.transform=localTranslate(pin.x,pin.y);
      pin.ready=true;
    };
    const release=()=>{
      writer.flush();
      if(active){
        // Vue only receives the final coordinates, so moving one card cannot
        // repeatedly render every other comparison window.
        Object.assign(active.pin,active.position);
        active.card.style.willChange='';
      }
      active=null;
      document.removeEventListener('mousemove',move,true);
      document.removeEventListener('mouseup',release,true);
      window.removeEventListener('blur',release);
    };
    const move=e=>{
      if(!active)return;
      if(e.buttons===0){release();return;}
      const {dx,dy,w,h}=active;
      writer.queue(localPinClamp(e.clientX-dx,e.clientY-dy,w,h));
    };
    const begin=(e,pin)=>{
      if(e.button!==0)return;
      const card=e.currentTarget.closest('.ee-pin-card');
      if(!card)return;
      release();
      const r=card.getBoundingClientRect();
      e.preventDefault();e.stopPropagation();localPinRaise(pin);
      active={pin,card,position:{x:pin.x,y:pin.y},dx:e.clientX-r.left,dy:e.clientY-r.top,w:r.width,h:r.height};
      card.style.willChange='transform';
      document.addEventListener('mousemove',move,true);
      document.addEventListener('mouseup',release,true);
      window.addEventListener('blur',release);
    };
    const resize=()=>{
      release();
      for(const pin of localPins.value)fit(pin,cards.get(pin.id));
    };
    onMounted(()=>window.addEventListener('resize',resize));
    onBeforeUnmount(()=>{release();observer?.disconnect();window.removeEventListener('resize',resize);});
    return ()=>h('div',{class:'ee-pin-layer'},localPins.value.map(pin=>h('section',{
      key:pin.id,class:'ee-pin-card',style:{transform:localTranslate(pin.x,pin.y),zIndex:pin.z,visibility:pin.ready?'visible':'hidden'},
      onVnodeMounted:v=>{
        cards.set(pin.id,v.el);fit(pin,v.el);
        // Item art can finish loading after the first render. Keep the card
        // within the viewport then, rather than snapping it on first drag.
        if(!observer&&typeof window.ResizeObserver==='function')observer=new window.ResizeObserver(entries=>{
          for(const entry of entries){
            const p=localPins.value.find(candidate=>cards.get(candidate.id)===entry.target);
            if(p&&active?.pin.id!==p.id)fit(p,entry.target);
          }
        });
        observer?.observe(v.el);
      },
      onVnodeBeforeUnmount:()=>{if(active?.pin.id===pin.id)release();observer?.unobserve?.(cards.get(pin.id));cards.delete(pin.id);},
      onMousedown:()=>localPinRaise(pin)
    },[
      h('header',{class:'ee-pin-title',onMousedown:e=>begin(e,pin),title:'Drag to move'},[
        h('strong',null,localPinPrice(pin.result)),
        h('button',{"type":'button',"class":'ee-pin-close',"title":'Close comparison','aria-label':'Close comparison',"onMousedown":e=>e.stopPropagation(),"onClick":()=>localUnpin(pin.id)},'×')
      ]),
      h('div',{class:'ee-pin-account'},[
        h('span',{title:pin.result.accountName},pin.result.accountName||'Unknown seller'),
        pin.result.corrupted?h('span',{class:'ee-pin-corrupted'},'Corrupted'):null
      ]),
      h('div',{class:'ee-pin-content'},[h(props.preview,{result:pin.result,key:pin.id})]),
      h('footer',{class:'ee-pin-footer'},[
        localPinTradeUrl(pin.result)?h('button',{type:'button',class:'ee-pin-trade',
          title:'Open original trade search; find this seller and use the website’s Travel to Hideout button',
          onClick:()=>{const url=localPinTradeUrl(pin.result);if(url)window.open(url,'_blank','noopener,noreferrer');}},'Open trade ↗'):null,
        h('span',null,'Listing snapshot')
      ])
    ])));
  }
});

// The listing response already includes actual modifier rolls. Prefer server
// pseudo totals when present; otherwise derive them using EE2's own stat rules.
function localListingPseudo(raw, display, parse = tryParseTranslation, aggregate = filterPseudo) {
  if (display.pseudoMods?.length) return display.pseudoMods;
  if (raw.identified === false) return [];
  const statsByType = [];
  for (const [field,type] of Object.entries({
    implicitMods:'implicit',explicitMods:'explicit',fracturedMods:'fractured',
    runeMods:'rune',enchantMods:'enchant',craftedMods:'crafted',
    desecratedMods:'desecrated',mutatedMods:'mutated'
  })) {
    for (const mod of raw[field] || []) {
      const description = typeof mod === 'string' ? mod : mod.description;
      if (!description) continue;
      const clean = parseAffixStrings(description);
      // Try the complete hybrid modifier first, then its individual lines.
      const parsed = parse({string:clean,unscalable:true},type);
      const parts = parsed ? [parsed] : clean.split(/\r?\n/).map(string=>parse({string,unscalable:true},type));
      for (const stat of parts) {
        if (!stat?.roll || !Number.isFinite(stat.roll.value)) continue;
        const roll = stat.roll;
        statsByType.push({stat:stat.stat,type,sources:[{
          modifier:{info:{type,tags:[]},stats:[stat]},stat,
          contributes:{value:roll.value,min:roll.value,max:roll.value,option:roll.option}
        }]});
      }
    }
  }
  const state = {statsByType,filters:[],searchInRange:0,item:{
    rarity:raw.rarity,info:{refName:raw.typeLine || raw.baseType || ''},
    isCorrupted:raw.corrupted,isSanctified:raw.sanctified
  }};
  aggregate(state);
  return state.filters.filter(f=>Number.isFinite(f.roll?.value) && f.text?.includes('#'))
    .map(f=>({text:f.text.replace('#',String(f.roll.value)),color:1}));
}

// Count affix groups, not displayed stat lines: a hybrid affix may have
// multiple lines and a single tier. Missing or ambiguous metadata is unknown.
const localAffixFields = {explicit:'explicitMods',fractured:'fracturedMods',
  desecrated:'desecratedMods',crafted:'craftedMods',mutated:'mutatedMods',veiled:'veiledMods'};
const localGearCategories = new Set([
  'Helmet','Body Armour','Gloves','Boots','Ring','Amulet','Belt','Quiver',
  'Focus','Buckler','Shield','Targe','CrestShield','Bow','Crossbow','Sceptre','Wand',
  'Staff','Warstaff','Talisman','Spear','Flail','Claw','Dagger','Rune Dagger','TrapTool',
  'One Hand Axe','Two Hand Axe','One Hand Mace','Two Hand Mace','One Hand Sword','Two Hand Sword',
  'Jewel','Relic','Sanctum Relic','TowerAugment','Charm','Flask'
]);
function localCapacity(category,rarity,modifiers) {
  if (!localGearCategories.has(category) || !['Rare','Magic'].includes(rarity)) return null;
  let p=rarity==='Magic'?1:['Jewel','Relic','Sanctum Relic','TowerAugment'].includes(category)?2:3;
  let s=p;
  for (const {statRef,roll} of modifiers || []) {
    if (!Number.isFinite(roll?.value)) continue;
    if(statRef==='# Prefix Modifier allowed') p+=roll.value;
    if(statRef==='# Suffix Modifier allowed') s+=roll.value;
  }
  return {prefix:Math.max(0,p),suffix:Math.max(0,s)};
}
function localEmptySlots(capacity,affixes) {
  if(!capacity || !affixes || affixes.some(a=>a!=='prefix'&&a!=='suffix')) return null;
  const p=affixes.filter(a=>a==='prefix').length; const s=affixes.length-p;
  if(p>capacity.prefix || s>capacity.suffix) return null;
  return {prefix:capacity.prefix-p,suffix:capacity.suffix-s};
}
function localListingAffixes(raw) {
  const affixes=[]; const metadata=raw.extended?.mods;
  for (const [type,field] of Object.entries(localAffixFields)) {
    const lines=raw[field] || []; const mods=metadata?.[type] || [];
    if (!Array.isArray(mods) || !Array.isArray(lines)) return null;
    if (lines.length && !mods.length) {
      // Unrevealed affixes have an explicit side in the trade response.
      if(type==='veiled'){
        for(const m of lines){
          const desc=typeof m==='string'?m:m.description;
          const side=/^(Prefix|Suffix)\b/i.exec(desc||'')?.[1];
          if(!side)return null;
          affixes.push(side.toLowerCase());
        }
        continue;
      }
      // Newer responses attach affix metadata directly to modifier lines.
      // Deduplicate by affix identity, never just by tier.
      const named=new Map();
      for(const line of lines){
        if(!Array.isArray(line?.mods)||!line.mods.length)return null;
        for(const m of line.mods){
          const name=m.name || m.id;
          const tier=/^([PS])\d+$/i.exec(String(m.tier||''));
          const side=m.generation || (tier ? tier[1].toUpperCase()==='P'?'prefix':'suffix' : null);
          if(!name||(side!=='prefix'&&side!=='suffix'))return null;
          named.set(JSON.stringify([name,m.tier,side]),side);
        }
      }
      affixes.push(...named.values());
      continue;
    }
    const hashes=raw.extended?.hashes?.[type];
    // If hash-to-affix links exist, refuse uncovered displayed lines.
    if (lines.length && Array.isArray(hashes) && (hashes.length!==lines.length || hashes.some(h=>!Array.isArray(h?.[1])||!h[1].length||h[1].some(i=>!mods[i])))) return null;
    for(const mod of mods){
      const tier=/^([PS])\d+$/i.exec(String(mod.tier||''));
      const side=mod.generation || (tier ? tier[1].toUpperCase()==='P'?'prefix':'suffix' : null);
      if(side!=='prefix'&&side!=='suffix')return null;
      affixes.push(side);
    }
  }
  return affixes;
}
function localListingCategory(raw) {
  const name=raw.baseType || raw.typeLine;
  if(!name)return null;
  const items=[...(ITEM_BY_TRANSLATED('ITEM',name)||[]),...(ITEM_BY_REF('ITEM',name)||[])];
  return items.find(i=>i.craftable)?.craftable.category || null;
}
function localListingCapacityMods(raw) {
  const mods=[];
  for(const field of [...Object.values(localAffixFields),'implicitMods','runeMods','enchantMods']){
    for(const m of raw[field]||[]){
      const desc=typeof m==='string'?m:m.description;
      for(const line of (desc||'').split(/\r?\n/)){
        const match=/^([+-]?\d+) (Prefix|Suffix) Modifiers? allowed$/i.exec(line.trim());
        if(match)mods.push({statRef:'# '+match[2][0].toUpperCase()+match[2].slice(1).toLowerCase()+' Modifier allowed',roll:{value:Number(match[1])}});
      }
    }
  }
  return mods;
}
function localListingCraft(raw,category=localListingCategory(raw)) {
  const capacity=localCapacity(category,raw.rarity,localListingCapacityMods(raw));
  if(!capacity)return [];
  const slots=raw.identified===false?null:localEmptySlots(capacity,localListingAffixes(raw));
  const rows=localSlotText(slots);
  if(raw.corrupted||raw.doubleCorrupted||raw.sanctified||raw.duplicated||raw.unmodifiable)
    rows.push('Crafting restricted');
  return [{text:'Affix slots',color:0},...rows.map(text=>({text,color:0}))];
}
function localSlotText(slots) {
  return slots ? ['Empty prefixes: '+slots.prefix,'Empty suffixes: '+slots.suffix] : ['Empty affix slots: unknown'];
}
function localMainCraft(item,stats) {
  const capacity=localCapacity(item.category,item.rarity,stats);
  if(!capacity||!item.info?.craftable)return null;
  const affixes=(item.newMods||[]).filter(m=>['explicit','fractured','desecrated','crafted','mutated','veiled','sanctum'].includes(m.info?.type))
    .map(m=>m.info.generation);
  const unknown=item.unknownModifiers?.some(m=>['explicit','fractured','desecrated','crafted','mutated','veiled','sanctum'].includes(m.type));
  const slots=item.isUnidentified||unknown||!Array.isArray(item.newMods)?null:localEmptySlots(capacity,affixes);
  return localSlotText(slots);
}
// Current ItemMod objects include crafting flags on the modifier itself.
// Keep the legacy separate arrays too. Never infer a flag from an item's
// overall fractured status, its tier, or the wording of a modifier.
function localModCraftTags(mod) {
  const tags={fractured:'Fractured',desecrated:'Desecrated',crafted:'Crafted',mutated:'Mutated',veiled:'Unrevealed'};
  if(!mod||typeof mod!=='object')return [];
  return Object.entries(tags).filter(([key])=>mod.flags?.[key]===true||mod.domain===key).map(([,label])=>label);
}
function localCraftProps(tags) {
  const craftTags=[...new Set(tags.filter(Boolean))];
  return {craftTags,craftTag:craftTags[0]||undefined};
}
// Compact symbols use the icon font already bundled with EE2. Retain the
// full name as a title and accessible label, including multiple statuses.
function localAffixIconSpecs(mod) {
  const icons={Fractured:'fa-bolt',Desecrated:'fa-skull',Crafted:'fa-hammer',Mutated:'fa-shuffle',Unrevealed:'fa-question'};
  return (mod.craftTags?.length?mod.craftTags:[mod.craftTag]).filter(label=>icons[label]).map(label=>({
    "key":label,"class":'fas '+icons[label]+' ee-affix-icon','data-kind':label,"title":label,'aria-label':label,"role":'img'
  }));
}
// Advanced preview only. Preserve every line and its tier; mixed/unknown
// affix sides remain in the general group rather than being guessed.
function localPreviewAffixes(display) {
  const groups={prefix:[],suffix:[],other:[]};
  for(const [field,tag] of Object.entries({
    explicitMods:'',fracturedMods:'Fractured',desecratedMods:'Desecrated',
    craftedMods:'Crafted',mutatedMods:'Mutated',veiledMods:'Unrevealed'
  })){
    for(const mod of display[field]||[]){
      const tiers=String(mod.tier||'').split(' + ');
      const side=tiers.every(t=>/^P\d+$/i.test(t))?'prefix':
        tiers.every(t=>/^S\d+$/i.test(t))?'suffix':'other';
      groups[side].push({...mod,...localCraftProps([tag,...(mod.craftTags||[]),mod.craftTag])});
    }
  }
  return Object.entries(groups).filter(([,rows])=>rows.length).map(([side,rows])=>({
    key:side+'Affixes',content:[{text:{prefix:'Prefixes',suffix:'Suffixes',other:'Other modifiers'}[side],color:0},...rows]
  }));
}

function localDragHandle() {
  let drag, observer, panel;
  let x=0; let y=0;
  const writer=localFrameWriter(position=>{
    if(!panel)return;
    x=position.x;y=position.y;
    panel.style.transform=localTranslate(x,y);
  });
  function fit() {
    if (!panel || drag) return;
    const rect=panel.getBoundingClientRect();
    const baseX=rect.left-x; const baseY=rect.top-y;
    x=Math.max(0,Math.min(baseX+x,Math.max(0,window.innerWidth-rect.width)))-baseX;
    y=Math.max(0,Math.min(baseY+y,Math.max(0,window.innerHeight-rect.height)))-baseY;
    panel.style.transform=localTranslate(x,y);
    panel.style.zIndex='20';
    panel.style.position='relative';
  }
  function move(e) {
    if (!drag) return;
    if (e.buttons===0) {stop();return;}
    const position=localPinClamp(e.clientX-drag.x,e.clientY-drag.y,drag.width,drag.height);
    writer.queue({x:position.x-drag.baseX,y:position.y-drag.baseY});
  }
  function stop(){
    writer.flush();
    drag=null;
    if(panel)panel.style.willChange='';
    document.removeEventListener('mousemove',move,true);
    document.removeEventListener('mouseup',stop,true);
    window.removeEventListener('blur',stop);
  }
  function reset(){
    stop();writer.cancel();observer?.disconnect();observer=null;
    window.removeEventListener('resize',fit);
    if(panel) for(const key of ['transform','position','zIndex'])panel.style[key]='';
    x=y=0;panel=null;
  }
  return {
    onMousedown(e){
      if(e.button!==0)return;
      const target=e.currentTarget.closest('#price-window');
      if(!target)return;
      e.preventDefault();e.stopPropagation();
      if(panel!==target){reset();panel=target;}
      const rect=panel.getBoundingClientRect();
      drag={x:e.clientX-rect.left,y:e.clientY-rect.top,baseX:rect.left-x,baseY:rect.top-y,width:rect.width,height:rect.height};
      panel.style.position='relative';panel.style.zIndex='20';panel.style.willChange='transform';
      document.addEventListener('mousemove',move,true);
      document.addEventListener('mouseup',stop,true);
      window.addEventListener('blur',stop);
      if(!observer){observer=new window.ResizeObserver(fit);observer.observe(panel);}
      window.addEventListener('resize',fit);
    },
    onDblclick(e){e?.stopPropagation();reset();},
    onVnodeBeforeUnmount:reset
  };
}

const localPanelDrag = localDragHandle();
const localDragControl = defineComponent({
  setup() {
    return () => h('button',{"type":'button',"class":'ee-drag-control',
      "title":'Move overlay (locked check) · Double-click to reset',
      'aria-label':'Drag overlay',...localPanelDrag},'✥');
  }
});
// Match the title component already used by installed EE2's listing preview.
// Keep the app's original image references and rarity classes unchanged.
function localNativeTitle(item) {
  const rarity=item.rarity;
  const base=item.baseType||item.info?.name||item.name||'Item';
  const name=item.name||item.info?.name||base;
  const twoLine=rarity==='Rare'||rarity==='Unique';
  const classes={Normal:'ee-TooltipItem-Normal-title',Magic:'ee-TooltipItem-Magic-title',Rare:'ee-TooltipItem-Rare-title',Unique:'ee-TooltipItem-Unique-title'};
  const runicClasses={Magic:'ee-TooltipItem-Magic-runic',Rare:'ee-TooltipItem-Rare-runic',Unique:'ee-TooltipItem-Unique-runic'};
  const runic=[12,13,14].includes(item.frameType)||/^Rune(?:forged|mastered)\b/i.test(item.info?.unique?.base||base);
  return {className:(runic&&runicClasses[rarity])||classes[rarity]||classes.Normal,lines:twoLine&&name!==base?[name,base]:[name]};
}
const localItemHead = defineComponent({
  props: ['item','stats'],
  setup(props) {
    const handle = localPanelDrag;
    const focus = ref(false);
    watch(() => props.item, () => {focus.value = false;});
    return () => {
      const item = props.item;
      const name = item.info?.name || item.baseType || item.name || 'Item';
      const native=localNativeTitle(item);
      const count = props.stats?.filter(s => !s.disabled).length || 0;
      const crafting=localMainCraft(item,props.stats);
      const details = [item.rarity, item.itemLevel ? 'Item level ' + item.itemLevel : '',
        item.isUnidentified ? 'Unidentified' : ''].filter(Boolean).join('   ·   ');
      return h('section',{"class":'ee-head','data-rarity':item.rarity},[
        h('div',{class:'ee-native-title '+native.className,title:'Drag to move · Double-click to reset',...handle},native.lines.map(line=>h('span',{key:line},line))),
        h('div',{class:'ee-name',title:'Drag to move · Double-click to reset',...handle},[h('span',{"class":'ee-name-ornament ee-name-ornament-left','aria-hidden':'true'}),h('span',{class:'ee-name-text'},name),h('span',{"class":'ee-name-ornament ee-name-ornament-right','aria-hidden':'true'})]),
        h('div',{class:'ee-meta'},[
          h('span',null,details || 'Path of Exile 2'),
          props.stats?.length ? h('button',{"class":'ee-focus', "type":'button',
            'aria-pressed':String(focus.value),"title":count+' selected · Filter the visible modifier rows without changing the search',
            "onClick":()=>{focus.value=!focus.value;}},
            focus.value ? 'Show all modifiers' : 'Focus selected') : null
        ]),
        crafting ? h('div',{class:'ee-craft-meta'},crafting.map(line=>h('span',null,line))) : null
      ]);
    };
  }
});

const localMarketStrip = defineComponent({
  props: ['rows'],
  setup(props) {
    const format = new Intl.NumberFormat('en',{maximumSignificantDigits:4});
    return () => {
      const data = summarizeOffers(props.rows);
      if (!data) return null;
      const currency = ({exalted:'ex',divine:'div',chaos:'c'})[data.currency] || data.currency;
      const cell = (label,value) => h('div',null,[h('small',null,label),h('strong',null,value)]);
      return h('div',{class:'ee-summary', title:'Visible listing sample only. Excludes your own and unavailable listings. Prices are asking prices.'},[
        cell('Lowest', format.format(data.low)+' '+currency),
        cell('Median', format.format(data.median)+' '+currency),
        cell('Sample', String(data.count))
      ]);
    };
  }
});

export { summarizeOffers, localNativeTitle, localMainCraft, localPinTradeUrl, localPinnedCards, localDragControl, localItemHead, localMarketStrip, localPinListing, localTradeSearchUrl, localListingCraft, localListingPseudo, localCraftProps, localModCraftTags, localPreviewAffixes, localAffixIconSpecs };
