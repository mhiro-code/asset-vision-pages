(function(){
"use strict";
const DB=window.ASSET_LIFELOG_DB;
const {dstr}=window.AssetVisionCommon;
const {parseAmountInput,runCommonOcr,cancelActiveOcr,publicErrorCode}=window.AssetVisionOcr;
const {persistSavedRows,rowsForChannel}=window.AssetVisionStorage;
const profiles={
  sbiIdeco:{title:"SBI iDeCo取込",channelId:"ideco_gold",assetGroup:"iDeCo",sourceName:"SBI iDeCo",ocrProfile:"sbi_ideco",fixture:{date:"2026-07-16",amount:1284500}},
  saisonNisa:{title:"セゾンNISA取込",channelId:"saison_nisa",assetGroup:"セゾンNISA",sourceName:"セゾン投信",ocrProfile:"saison_nisa",pasteMessage:"下部の評価額カードだけを貼り付け（基準日と現在の評価額合計を含む）",fixture:{date:"2026-07-15",amount:0}},
  rakuten:{title:"楽天証券取込",channelId:"rakuten",assetGroup:"楽天証券",sourceName:"楽天証券",ocrProfile:"sbi_ideco",fixture:{date:"2026-07-17",amount:265000}}
};
const stateLabels={
  review_required:["確認待ち・保存不可","次の操作：基準日・金額と2つの確認欄を確認"],
  low_confidence:["低信頼・保存不可","次の操作：画像を見て値を修正し、明示確認"],
  ready:["確認済み・保存可能","次の操作：保存"],
  saving:["保存中・保存操作不可","次の操作：完了を待つ"],
  save_failed:["保存失敗・再試行可能","次の操作：入力を確認して再試行"],
  render_failed:["保存成功・再描画必要","次の操作：保存済みデータを再描画"],
  overwrite_confirm:["上書き確認中・保存操作不可","次の操作：ダイアログで上書きまたは取消"],
  overwrite_cancelled:["上書きキャンセル・入力保持","次の操作：修正または保存内容を再確認"],
  success:["保存成功・復旧","次の操作：新しい画像または架空候補を選択"]
};
let activeKey="sbiIdeco",imageRequestVersion=0,ocrTimer=null,ocrInFlight=false,dateConfirmationVersion=null,amountConfirmationVersion=null,lowConfidence=false,state="review_required",imageDataUrl=null,returnFocus=null,failNextSave=false,saveCommitVersion=0,saveTimer=null,failedRefreshChannel=null;
let saisonRegions={amount:null,baseDate:null},activeRegionKind=null,regionDrag=null;
let hooks={rows:null,refreshAfterSave:null,openModal:null,closeModal:null,closeModalIfOpen:null};
const $=id=>document.getElementById(id);
const profile=()=>profiles[activeKey];
const isSaison=()=>profile().ocrProfile==="saison_nisa";
const clamp01=value=>Math.max(0,Math.min(1,value));

function normalizedSelectionFromPoints(start,end,rect){
  if(!rect||!Number.isFinite(rect.width)||!Number.isFinite(rect.height)||rect.width<=0||rect.height<=0)return null;
  const left=clamp01((Math.min(start.clientX,end.clientX)-rect.left)/rect.width),top=clamp01((Math.min(start.clientY,end.clientY)-rect.top)/rect.height);
  const right=clamp01((Math.max(start.clientX,end.clientX)-rect.left)/rect.width),bottom=clamp01((Math.max(start.clientY,end.clientY)-rect.top)/rect.height);
  return{x:left,y:top,width:right-left,height:bottom-top};
}

function regionsReady(){return Boolean(saisonRegions.amount&&saisonRegions.baseDate)}
function regionElement(kind){return $(kind==="amount"?"sbiAmountRegion":"sbiDateRegion")}
function clearRegionMemory(){saisonRegions={amount:null,baseDate:null};activeRegionKind=null;regionDrag=null;renderSaisonRegions()}
function positionRegion(element,region){
  element.style.left=`${region.x*100}%`;element.style.top=`${region.y*100}%`;element.style.width=`${region.width*100}%`;element.style.height=`${region.height*100}%`;
}
function renderSaisonRegions(){
  const available=isSaison()&&Boolean(imageDataUrl),layer=$("sbiRegionSelectionLayer"),tools=$("sbiRegionTools");
  if(!layer||!tools)return;
  layer.hidden=!available;tools.hidden=!available;layer.classList.toggle("selecting",Boolean(available&&activeRegionKind));
  for(const kind of ["amount","baseDate"]){const element=regionElement(kind);const region=saisonRegions[kind];element.hidden=!available||!region;if(region)positionRegion(element,region)}
  $("sbiSelectAmountRegionBtn").classList.toggle("active",activeRegionKind==="amount");
  $("sbiSelectDateRegionBtn").classList.toggle("active",activeRegionKind==="baseDate");
  $("sbiSelectAmountRegionBtn").textContent=saisonRegions.amount?"評価額範囲を指定し直す":"評価額範囲を指定";
  $("sbiSelectDateRegionBtn").textContent=saisonRegions.baseDate?"基準日範囲を指定し直す":"基準日範囲を指定";
  const instruction=$("sbiRegionInstruction");
  if(activeRegionKind)instruction.textContent=`${activeRegionKind==="amount"?"評価額":"基準日"}の範囲を画像上でドラッグしてください。`;
  else if(regionsReady())instruction.textContent="2つの範囲を指定済みです。OCRを再実行できます。";
  else instruction.textContent=`${saisonRegions.amount||saisonRegions.baseDate?"残り1つ":"評価額と基準日"}の範囲を指定してください。`;
}
function invalidateRegionResults(reason="読取範囲を変更"){
  invalidateImageRequest(reason);clearForm();
}
function commitRegion(kind,region,{focus=false}={}){
  if(!region||region.width<.01||region.height<.01){message("範囲が小さすぎます。文字全体を囲むように指定してください。","bad");return false}
  saisonRegions={...saisonRegions,[kind]:region};activeRegionKind=null;regionDrag=null;renderSaisonRegions();applyState("review_required");
  message(regionsReady()?"2つの範囲を指定しました。OCRを再実行してください。":"もう1つの読取範囲を指定してください。");
  if(focus)regionElement(kind).focus();
  return true;
}
function selectRegion(kind,{keyboard=false}={}){
  if(state==="saving"||!isSaison()||!imageDataUrl)return false;
  invalidateRegionResults("読取範囲を変更");
  if(keyboard){
    const initial=kind==="amount"?{x:.12,y:.4,width:.36,height:.14}:{x:.64,y:.4,width:.24,height:.14};
    return commitRegion(kind,saisonRegions[kind]||initial,{focus:true});
  }
  saisonRegions={...saisonRegions,[kind]:null};
  activeRegionKind=kind;regionDrag=null;renderSaisonRegions();applyState("review_required");message(`${kind==="amount"?"評価額":"基準日"}の文字全体を囲むようにドラッグしてください。`);return true;
}
function resetSaisonRegions({notify=true}={}){
  if(state==="saving"||(!saisonRegions.amount&&!saisonRegions.baseDate&&!activeRegionKind))return false;
  invalidateRegionResults("読取範囲をリセット");clearRegionMemory();applyState("review_required");if(notify)message("2つの読取範囲をリセットしました。");return true;
}
function adjustRegion(kind,event){
  const current=saisonRegions[kind];if(!current||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Delete","Backspace"].includes(event.key))return;
  event.preventDefault();invalidateRegionResults("読取範囲をキーボード変更");
  if(event.key==="Delete"||event.key==="Backspace"){saisonRegions={...saisonRegions,[kind]:null};renderSaisonRegions();applyState("review_required");message(`${kind==="amount"?"評価額":"基準日"}範囲を解除しました。`);return}
  const step=.01,deltaX=event.key==="ArrowLeft"?-step:event.key==="ArrowRight"?step:0,deltaY=event.key==="ArrowUp"?-step:event.key==="ArrowDown"?step:0;
  let next={...current};
  if(event.shiftKey){next.width=clamp01(next.width+deltaX);next.height=clamp01(next.height+deltaY);next.width=Math.max(.01,Math.min(next.width,1-next.x));next.height=Math.max(.01,Math.min(next.height,1-next.y))}
  else{next.x=Math.max(0,Math.min(1-next.width,next.x+deltaX));next.y=Math.max(0,Math.min(1-next.height,next.y+deltaY))}
  saisonRegions={...saisonRegions,[kind]:next};renderSaisonRegions();applyState("review_required");regionElement(kind).focus();message("読取範囲を変更しました。OCR候補と確認を無効化しました。");
}

function message(text,kind=""){const el=$("sbiMessage");el.className=`message ${kind}`;el.textContent=text||""}
function toast(text,kind="good"){const el=$("toast");el.textContent=text;el.className=`toast show ${kind}`;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove("show"),3000)}
function stopOcr(){ocrInFlight=false;void Promise.resolve(cancelActiveOcr?.()).catch(()=>{})}
function invalidateImageRequest(reason){imageRequestVersion++;if(ocrTimer){clearTimeout(ocrTimer);ocrTimer=null}stopOcr();$("sbiOcrState").textContent=reason||"";return imageRequestVersion}
function setFieldError(inputId,errorId,text){const input=$(inputId),error=$(errorId);error.textContent=text||"";if(text){input.setAttribute("aria-invalid","true");input.setAttribute("aria-errormessage",errorId)}else{input.removeAttribute("aria-invalid");input.removeAttribute("aria-errormessage")}}
function validIsoDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const [year,month,day]=value.split("-").map(Number);
  if(year<1||month<1||month>12||day<1)return false;
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  return day<=days[month-1];
}

function importButtonState(next,valid){
  if(next==="ready"&&valid)return{disabled:false,text:"保存する"};
  if(next==="save_failed")return{disabled:false,text:"再試行する"};
  if(next==="render_failed")return{disabled:false,text:"再描画する"};
  if(next==="overwrite_cancelled")return{disabled:false,text:"保存内容を再確認"};
  if(next==="saving")return{disabled:true,text:"保存中..."};
  if(next==="success")return{disabled:false,text:"新規取込を開始"};
  return{disabled:true,text:"確認が必要です"};
}

function validateLatestForm({showErrors=true}={}){
  const date=$("sbiDate").value.trim();
  const amount=parseAmountInput($("sbiAmount").value);
  const dateOk=validIsoDate(date),amountOk=amount!==null&&Number.isFinite(amount);
  const dateConfirmed=$("sbiDateConfirmed").checked&&dateConfirmationVersion===imageRequestVersion;
  const amountConfirmed=$("sbiAmountConfirmed").checked&&amountConfirmationVersion===imageRequestVersion;
  if(showErrors){
    setFieldError("sbiDate","sbiDateError",dateOk?"":"画像に記載された有効な評価基準日を入力してください。");
    setFieldError("sbiAmount","sbiAmountError",lowConfidence?"低信頼候補です。画像を見て金額を修正してください。":amountOk?"":"0を含む有限の金額を入力してください。未観測は保存できません。");
  }
  const firstInvalidElement=!dateOk?$("sbiDate"):!amountOk||lowConfidence?$("sbiAmount"):!dateConfirmed?$("sbiDateConfirmed"):!amountConfirmed?$("sbiAmountConfirmed"):null;
  return{ok:!firstInvalidElement,firstInvalidElement,payload:{date,amount,profileKey:activeKey,dateConfirmed,amountConfirmed,lowConfidence,imageRequestVersion,isSynthetic:true}};
}

function applyState(next){
  state=next;const [title,action]=stateLabels[next];$("sbiSaveState").textContent=title;$("sbiNextAction").textContent=action;
  const button=$("sbiSaveBtn"),view=importButtonState(next,validateLatestForm({showErrors:false}).ok);
  button.disabled=view.disabled;button.textContent=view.text;
  const busy=next==="saving";
  ["sbiImageInput","sbiSelectImageBtn","sbiChangeImageBtn","sbiDate","sbiAmount","sbiDateConfirmed","sbiAmountConfirmed","loadFixtureBtn","lowConfidenceBtn","failSaveBtn","resetImportBtn"].forEach(id=>{const el=$(id);if(el)el.disabled=busy});
  $("sbiRerunOcrBtn").disabled=busy||ocrInFlight||!imageDataUrl||(isSaison()&&!regionsReady());
  const languageMode=$("sbiOcrLanguageMode");if(languageMode)languageMode.disabled=busy||ocrInFlight;
  ["sbiSelectAmountRegionBtn","sbiSelectDateRegionBtn","sbiResetRegionsBtn"].forEach(id=>{const element=$(id);if(element)element.disabled=busy||!imageDataUrl});
  const drop=$("sbiDropZone");drop.setAttribute("aria-disabled",String(busy));drop.tabIndex=busy?-1:0;
  document.querySelectorAll(".importProfileTab").forEach(el=>el.disabled=busy);
}

function refreshValidation(){
  const result=validateLatestForm();
  if(["saving","success","render_failed","overwrite_confirm","save_failed","overwrite_cancelled"].includes(state))return result;
  applyState(result.ok?"ready":lowConfidence?"low_confidence":"review_required");
  return result;
}

function clearForm(){
  $("sbiDate").value="";$("sbiAmount").value="";$("sbiDateConfirmed").checked=false;$("sbiAmountConfirmed").checked=false;
  dateConfirmationVersion=null;amountConfirmationVersion=null;setFieldError("sbiDate","sbiDateError","");setFieldError("sbiAmount","sbiAmountError","");lowConfidence=false;message("");applyState("review_required");
}
function clearImage(){imageDataUrl=null;$("sbiPreview").removeAttribute("src");$("sbiImageInput").value="";$("sbiDropZone").hidden=false;$("sbiPreviewWrap").hidden=true;$("sbiImageActions").hidden=true;clearRegionMemory()}
function beginImageRequest(reason){if(state==="saving")return null;const version=invalidateImageRequest(reason);clearForm();return version}
function resetImportForm(){if(state==="saving")return false;invalidateImageRequest("旧処理を破棄");clearImage();clearForm();$("sbiImageInput").value="";return true}

function fillCandidate(candidate,{low=false}={}){
  $("sbiDate").value=candidate.date||"";$("sbiAmount").value=candidate.amount==null?"":Number(candidate.amount).toLocaleString("ja-JP");
  $("sbiDateConfirmed").checked=false;$("sbiAmountConfirmed").checked=false;dateConfirmationVersion=null;amountConfirmationVersion=null;lowConfidence=low;
  message(low?"OCR信頼度が低いため、自動保存できません。画像と照合して修正してください。":"候補値です。基準日と金額を画像で明示確認してください。",low?"bad":"");refreshValidation();
}
function loadFixture({low=false}={}){
  const version=beginImageRequest("架空OCR処理中...");if(version==null)return;clearImage();$("sbiOcrState").textContent="架空OCR処理中...";
  ocrTimer=setTimeout(()=>{if(version!==imageRequestVersion)return;ocrTimer=null;$("sbiOcrState").textContent="";fillCandidate(low?{date:profile().fixture.date,amount:8105603}:profile().fixture,{low})},250);
}

async function runImportOcr(){
  if(state==="saving"||!imageDataUrl||ocrInFlight)return false;
  if(isSaison()&&!regionsReady()){message("評価額と基準日の2つの読取範囲を指定してからOCRを実行してください。","bad");applyState("review_required");return false}
  const version=imageRequestVersion,source=imageDataUrl,languageMode=$("sbiOcrLanguageMode")?.value||"jpn";
  ocrInFlight=true;$("sbiOcrState").textContent="OCR抽出中...";message("端末内OCRで候補を抽出しています。画像は外部送信しません。");applyState("review_required");
  try{
    const regions=isSaison()?{amount:{...saisonRegions.amount},baseDate:{...saisonRegions.baseDate}}:null;
    const candidate=await runCommonOcr(source,{profile:profile(),languageMode,regions});
    if(version!==imageRequestVersion||source!==imageDataUrl||candidate.status==="stale")return false;
    if(candidate.status!=="candidate"){
      invalidateImageRequest("OCR候補なし");
      clearForm();
      renderSaisonRegions();
      message("OCR候補を抽出できませんでした。画像を見ながら手入力してください。手入力が正式な保存手順です。","bad");
      applyState("review_required");
      return false;
    }
    fillCandidate({date:candidate.baseDate||"",amount:candidate.amount});
    const yearNote=candidate.baseDateYearInferred?"基準日の年はシステム日付から推定しています。":"";
    $("sbiOcrState").textContent=candidate.baseDateYearInferred?"候補抽出済み（年推定）":"候補抽出済み";
    message(`OCR候補です。${yearNote}基準日と金額を別々に画像と照合し、必要なら修正してから確認してください。`);
    return true;
  }catch(error){
    if(version!==imageRequestVersion||source!==imageDataUrl)return false;
    const code=publicErrorCode?.(error)||"UNKNOWN";
    invalidateImageRequest(`OCR停止（${code}）`);
    clearForm();
    renderSaisonRegions();
    message(`OCRを完了できませんでした（${code}）。画像を見ながら手入力してください。手入力が正式な保存手順です。`,"bad");
    applyState("review_required");
    return false;
  }finally{
    if(version===imageRequestVersion){ocrInFlight=false;applyState("review_required");$("sbiRerunOcrBtn").disabled=!imageDataUrl}
  }
}
function handleFile(file){
  const version=beginImageRequest("画像読込中...");if(version==null){message("保存中は画像を変更できません。","bad");return}clearImage();if(!file||!file.type.startsWith("image/")){message("画像ファイルを選択してください。","bad");return}
  const reader=new FileReader();reader.onload=()=>{if(version!==imageRequestVersion)return;imageDataUrl=reader.result;$("sbiPreview").src=imageDataUrl;$("sbiDropZone").hidden=true;$("sbiPreviewWrap").hidden=false;$("sbiImageActions").hidden=false;renderSaisonRegions();applyState("review_required");if(isSaison())message("評価額と基準日の読取範囲を指定してください。2つそろうまでOCRは実行できません。");else runImportOcr()};reader.onerror=()=>{if(version!==imageRequestVersion)return;invalidateImageRequest("画像読込失敗");message("画像を読み込めませんでした。別の画像を選ぶか、手入力してください。","bad")};reader.readAsDataURL(file);
}

function existingRowFor(payload){
  const p=profiles[payload.profileKey];
  return rowsForChannel(p.channelId).find(row=>row.date===payload.date)||null;
}
function buildImportRow(payload,p,existing=null,now=new Date().toISOString()){
  const amountUnchanged=existing&&existing.asset===payload.amount;
  const unconfirmed=amountUnchanged?{}:{principal:null,profit:null,profitRate:null,reportedDailyChange:null};
  return{...(existing||{}),date:payload.date,channelId:p.channelId,asset_group:p.assetGroup,asset:payload.amount,amount:payload.amount,source:"screenshot_ocr",source_name:p.sourceName,source_type:"screenshot_ocr",currency:"JPY",observationState:"observed",observedAt:now,confirmedAt:now,confirmationMethod:"explicit_image_review",isSynthetic:true,...unconfirmed};
}
function buildRow(payload){return buildImportRow(payload,profiles[payload.profileKey],existingRowFor(payload))}
function hasExisting(payload){return existingRowFor(payload)!==null}
function persist(payload,overwrite){
  if(state==="saving"||saveTimer)return false;
  applyState("saving");
  const version=++saveCommitVersion;
  saveTimer=setTimeout(()=>{
    if(version!==saveCommitVersion)return;saveTimer=null;
    const row=buildRow(payload),index=DB.accountDaily.findIndex(r=>r.date===row.date&&r.channelId===row.channelId),before=index>=0?{...DB.accountDaily[index]}:null;
    try{
      if(failNextSave){failNextSave=false;throw new Error("synthetic save failure")}
      if(index>=0)DB.accountDaily[index]={...DB.accountDaily[index],...row};else DB.accountDaily.push(row);
      persistSavedRows();
    }catch{
      if(index>=0)DB.accountDaily[index]=before;else{const added=DB.accountDaily.findIndex(r=>r.date===row.date&&r.channelId===row.channelId);if(added>=0)DB.accountDaily.splice(added,1)}
      invalidateImageRequest("OCR結果を破棄しました");$("sbiDateConfirmed").checked=false;$("sbiAmountConfirmed").checked=false;dateConfirmationVersion=null;amountConfirmationVersion=null;
      if(isSaison())clearRegionMemory();
      applyState("save_failed");message("保存に失敗しました。入力は保持しています。画像と照合して2項目を確認し直してください。","bad");toast("保存に失敗しました。","bad");
      return;
    }
    invalidateImageRequest("画像を破棄しました");clearImage();applyState("success");toast(`${dstr(row.date)}の${row.asset_group}を${overwrite?"上書き":"保存"}しました。`);
    try{
      hooks.refreshAfterSave?.(row.channelId);failedRefreshChannel=null;
    }catch{
      failedRefreshChannel=row.channelId;applyState("render_failed");message("保存は完了しましたが、画面更新に失敗しました。再描画してください。","bad");
    }
  },250);
  return true;
}

function closeOverwriteDialog(){const back=$("modalBackdrop");back.hidden=false;back.style.display="none"}
function cancelOverwrite(){closeOverwriteDialog();applyState("overwrite_cancelled");message("上書きを取り消しました。入力と確認は保持し、保存していません。");returnFocus?.focus()}
function confirmOverwrite(){
  const result=validateLatestForm();
  if(!result.ok){closeOverwriteDialog();applyState("review_required");result.firstInvalidElement.focus();message("最新の入力が無効なため上書きしません。","bad");return}
  closeOverwriteDialog();persist(result.payload,true);
}
function trapDialog(event){
  if($("modalBackdrop").style.display==="none"||getComputedStyle($("modalBackdrop")).display==="none")return;if(event.key==="Escape"){event.preventDefault();cancelOverwrite();return}
  if(event.key!=="Tab")return;const controls=[...$("modalBackdrop").querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href]')],i=controls.indexOf(document.activeElement);if(!controls.length)return;event.preventDefault();controls[(i+(event.shiftKey?-1:1)+controls.length)%controls.length].focus();
}
function openOverwriteDialog(){
  returnFocus=$("sbiSaveBtn");applyState("overwrite_confirm");$("modalTitle").textContent="同じ評価基準日の観測があります";$("modalBody").innerHTML='<p>同じdate + channelIdの行を、確定時点の最新フォーム値で上書きしますか？</p><div class="actionRow"><button class="primaryBtn" id="sbiOverwriteBtn" type="button">上書きする</button><button id="sbiOverwriteCancelBtn" type="button">キャンセル</button></div>';
  const back=$("modalBackdrop");$("main").inert=true;back.hidden=false;back.style.display="flex";$("sbiOverwriteBtn").onclick=confirmOverwrite;$("sbiOverwriteCancelBtn").onclick=cancelOverwrite;$("sbiOverwriteBtn").focus();
}
function saveActiveImport(){
  if(state==="saving")return false;
  if(state==="overwrite_cancelled")return openOverwriteDialog();
  const result=validateLatestForm();if(!result.ok){applyState("review_required");result.firstInvalidElement.focus();message("未確認または無効な入力があるため保存しません。","bad");return}
  const exists=hasExisting(result.payload);
  if(exists)return openOverwriteDialog();persist(result.payload,false);
}
function retryRefresh(){
  if(state!=="render_failed"||!failedRefreshChannel)return false;
  try{hooks.refreshAfterSave?.(failedRefreshChannel);failedRefreshChannel=null;applyState("success");message("保存済みデータを再描画しました。","good");return true}catch{message("再描画に失敗しました。保存済みデータは変更していません。","bad");return false}
}

function updateProfile(){
  const p=profile();document.querySelectorAll(".importProfileTab").forEach(btn=>{const active=btn.dataset.importProfile===activeKey;btn.classList.toggle("active",active);btn.setAttribute("aria-selected",String(active));btn.tabIndex=active?0:-1});
  const activeTab=[...document.querySelectorAll(".importProfileTab")].find(btn=>btn.dataset.importProfile===activeKey);if(activeTab?.id)$("sbiImport").setAttribute("aria-labelledby",activeTab.id);
  $("importTitle").textContent=p.title;$("importPasteMessage").textContent=p.pasteMessage||`${p.title}のスクリーンショットを貼り付け`;$("importAssetGroupLabel").textContent=`${p.assetGroup}（固定）`;$("sbiPreview").alt=`${p.title}スクリーンショットプレビュー`;resetImportForm();
}
function setup(options={}){
  hooks={...hooks,...options};const input=$("sbiImageInput"),drop=$("sbiDropZone"),tabs=[...document.querySelectorAll(".importProfileTab")];
  function activateTab(tab,{focus=false}={}){if(state==="saving"||!tab)return;if(tab.dataset.importProfile!==activeKey){activeKey=tab.dataset.importProfile;updateProfile()}if(focus)tab.focus()}
  tabs.forEach((btn,index)=>{btn.onclick=()=>activateTab(btn);btn.addEventListener("keydown",event=>{let next=null;if(event.key==="ArrowRight")next=tabs[(index+1)%tabs.length];if(event.key==="ArrowLeft")next=tabs[(index-1+tabs.length)%tabs.length];if(event.key==="Home")next=tabs[0];if(event.key==="End")next=tabs.at(-1);if(next){event.preventDefault();activateTab(next,{focus:true})}})});
  $("sbiSelectImageBtn").onclick=()=>{if(state!=="saving")input.click()};$("sbiChangeImageBtn").onclick=()=>{if(state!=="saving")input.click()};input.onchange=e=>handleFile(e.target.files?.[0]);
  $("sbiRerunOcrBtn").onclick=()=>{if(state!=="saving")runImportOcr()};
  $("sbiSelectAmountRegionBtn").onclick=event=>selectRegion("amount",{keyboard:event.detail===0});
  $("sbiSelectDateRegionBtn").onclick=event=>selectRegion("baseDate",{keyboard:event.detail===0});
  $("sbiResetRegionsBtn").onclick=()=>resetSaisonRegions();
  $("sbiAmountRegion").addEventListener("keydown",event=>adjustRegion("amount",event));
  $("sbiDateRegion").addEventListener("keydown",event=>adjustRegion("baseDate",event));
  const selectionLayer=$("sbiRegionSelectionLayer"),draft=$("sbiRegionDraft");
  selectionLayer.addEventListener("pointerdown",event=>{
    if(!activeRegionKind||state==="saving"||(event.button!==undefined&&event.button!==0))return;
    event.preventDefault();regionDrag={kind:activeRegionKind,start:{clientX:event.clientX,clientY:event.clientY}};selectionLayer.setPointerCapture?.(event.pointerId);
    draft.className=`regionDraft ${activeRegionKind==="amount"?"amountRegion":"dateRegion"}`;draft.hidden=false;
    const point=normalizedSelectionFromPoints(regionDrag.start,regionDrag.start,selectionLayer.getBoundingClientRect());if(point)positionRegion(draft,point);
  });
  selectionLayer.addEventListener("pointermove",event=>{
    if(!regionDrag)return;const region=normalizedSelectionFromPoints(regionDrag.start,event,selectionLayer.getBoundingClientRect());if(region)positionRegion(draft,region);
  });
  const finishRegionDrag=event=>{
    if(!regionDrag)return;const drag=regionDrag,region=normalizedSelectionFromPoints(drag.start,event,selectionLayer.getBoundingClientRect());regionDrag=null;draft.hidden=true;selectionLayer.releasePointerCapture?.(event.pointerId);commitRegion(drag.kind,region,{focus:true});
  };
  selectionLayer.addEventListener("pointerup",finishRegionDrag);
  selectionLayer.addEventListener("pointercancel",()=>{regionDrag=null;draft.hidden=true});
  const languageMode=$("sbiOcrLanguageMode");if(languageMode)languageMode.onchange=()=>{if(imageDataUrl&&state!=="saving"){const version=beginImageRequest("OCR設定変更");if(version!=null){$("sbiPreview").src=imageDataUrl;runImportOcr()}}};
  drop.onclick=e=>{if(state!=="saving"&&e.target!==$("sbiSelectImageBtn"))input.click()};drop.onkeydown=e=>{if(state!=="saving"&&(e.key==="Enter"||e.key===" ")){e.preventDefault();input.click()}};drop.ondragover=e=>{e.preventDefault();if(state!=="saving")drop.classList.add("dragover")};drop.ondragleave=()=>drop.classList.remove("dragover");drop.ondrop=e=>{e.preventDefault();drop.classList.remove("dragover");handleFile(e.dataTransfer.files?.[0])};
  $("sbiDate").addEventListener("input",()=>{$("sbiDateConfirmed").checked=false;dateConfirmationVersion=null;refreshValidation()});
  $("sbiAmount").addEventListener("input",()=>{$("sbiAmountConfirmed").checked=false;amountConfirmationVersion=null;lowConfidence=false;refreshValidation()});
  $("sbiDateConfirmed").addEventListener("input",()=>{dateConfirmationVersion=$("sbiDateConfirmed").checked?imageRequestVersion:null;refreshValidation()});
  $("sbiAmountConfirmed").addEventListener("input",()=>{amountConfirmationVersion=$("sbiAmountConfirmed").checked?imageRequestVersion:null;refreshValidation()});
  $("sbiSaveBtn").onclick=()=>{if(state==="success"){if(resetImportForm())input.click();return}if(state==="render_failed"){retryRefresh();return}if(state==="save_failed"){const r=validateLatestForm();if(!r.ok){r.firstInvalidElement.focus();message("再試行前に入力を修正してください。","bad");return}persist(r.payload,hasExisting(r.payload));return}saveActiveImport()};
  $("loadFixtureBtn").onclick=()=>{if(state!=="saving")loadFixture()};$("lowConfidenceBtn").onclick=()=>{if(state!=="saving")loadFixture({low:true})};$("failSaveBtn").onclick=()=>{if(state!=="saving"){failNextSave=true;message("架空試験：次の保存だけ失敗させます。")}};$("resetImportBtn").onclick=()=>{if(state!=="saving")resetImportForm()};
  $("modalCloseBtn").addEventListener("click",()=>{if(state==="overwrite_confirm")cancelOverwrite();else hooks.closeModal?.()});document.addEventListener("keydown",e=>{const open=getComputedStyle($("modalBackdrop")).display!=="none";if(!open)return;if(e.key==="Escape"&&state!=="overwrite_confirm"){e.preventDefault();hooks.closeModal?.();returnFocus?.focus();return}trapDialog(e)});$("modalBackdrop").addEventListener("click",e=>{if(e.target===$("modalBackdrop")&&state==="overwrite_confirm"){e.stopImmediatePropagation();cancelOverwrite()}},true);
  const modalObserver=new MutationObserver(()=>{const open=getComputedStyle($("modalBackdrop")).display!=="none";$("main").inert=open;if(open&&state!=="overwrite_confirm"){returnFocus=document.activeElement;setTimeout(()=>$("modalCloseBtn").focus(),0)}else if(!open){returnFocus?.focus()}});modalObserver.observe($("modalBackdrop"),{attributes:true,attributeFilter:["style","hidden"]});
  const discardOnLeave=()=>{invalidateImageRequest("");clearImage()};
  document.addEventListener("paste",e=>{const item=[...(e.clipboardData?.items||[])].find(x=>x.type.startsWith("image/"));if(item)handleFile(item.getAsFile())});window.addEventListener("pagehide",discardOnLeave);window.addEventListener("beforeunload",discardOnLeave);updateProfile();
}

window.AssetVisionImportContract={validIsoDate,importButtonState,buildImportRow,normalizedSelectionFromPoints};
window.AssetVisionImport={setup,clearImportImage:clearImage,resetImportForm,runImportOcr,saveActiveImport,validateLatestForm,invalidateImageRequest,retryRefresh};
})();
