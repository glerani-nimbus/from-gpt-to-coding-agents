"use strict";

const $ = id => document.getElementById(id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const theme = getComputedStyle(document.documentElement);
const duration = name => parseFloat(theme.getPropertyValue(name));
const flightTime = duration("--duration-flight");
const streamGap = duration("--stream-gap");
const streamFade = duration("--stream-fade");
const pad = n => String(n).padStart(2,"0");
const units = [...document.querySelectorAll(".unit")];
const targets = {input:"ui", build:"builder", context:"context", send:"model", predict:"model", emit:"model", parse:"parser", execute:"tool", result:"context", filter:"filter", deliver:"ui"};
let sceneIndex = 0, stepIndex = 0, state, event, frame = 0, busy = false, queued = 0;
let speed = 1;
const useReducedMotion = () => $("speed").value === "system" && reduced.matches;
let currentPath = null;

function focusUnit(id) {
  units.forEach(unit => unit.classList.toggle("active", unit.id === id));
  $("middle").firstElementChild.classList.toggle("lit", $("middle").contains($(id)));
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
function tokenChip(token) {
  if (token.tools) {
    const signature = token.tools.map(tool => tool.name + "(" + Object.keys(tool.parameters.properties).join(", ") + ")").join(", ");
    const button = element("button","token schema",signature);
    button.setAttribute("aria-haspopup","dialog");
    button.title = "Ispeziona le definizioni JSON dei tool";
    button.onclick = () => openInspector("Definizioni dei tool",JSON.stringify(token.tools,null,2),".token.schema","Copia JSON");
    return button;
  }
  return element("span","token " + token.role,token.role === "linebreak" ? "↵" : token.text);
}
function scrollToTail(node) { node.scrollTop = node.scrollHeight; }

function chrome(scene) {
  $("title").textContent = scene.title;
  $("presentationTitle").textContent = scene.title;
  $("subtitle").textContent = scene.subtitle;
  $("year").textContent = scene.year || "";
  $("action").textContent = event.label;
  $("count").textContent = pad(stepIndex + 1) + " / " + pad(scene.steps.length);
  $("seek").max = scene.steps.length;
  $("seek").value = stepIndex + 1;
  $("seek").setAttribute("aria-valuetext", (stepIndex + 1) + " · " + event.label);
  $("prev").disabled = sceneIndex === 0 && stepIndex === 0;
  $("next").disabled = sceneIndex === scenes.length - 1 && stepIndex === scene.steps.length - 1;
  [...$("tabs").children].forEach((tab,index) => {
    if (index === sceneIndex) tab.setAttribute("aria-current","page");
    else tab.removeAttribute("aria-current");
  });
  $("screenname").textContent = scene.screen || "Conversazione";
  $("conversation").className = scene.screen ? "editor" : "chat";
  $("middle").classList.toggle("runtime", !!scene.runtime);
  $("middleTitle").textContent = scene.runtime ? "Agent Runtime" : "Context";
  $("loop").hidden = !scene.loop;
  $("iteration").textContent = event.type === "deliver" ? "Completato" : state.pass ? "Giro " + state.pass : "Avvio ciclo";
  $("loop").firstElementChild.textContent = event.type === "deliver" ? "✓" : "⟳";
  $("builderName").textContent = scene.runtime ? "Context Builder" : "Tokenizer";
  $("sources").textContent = event.type === "build" ? (scene.loop ? "agents.md + tools + user_prompt" : "system_prompt + tools + prompt") : "";
  $("bufferTitle").textContent = scene.runtime ? "Context" : "Buffer di token";
  $("operations").hidden = !scene.runtime;
  $("modelname").textContent = scene.model || "";
  $("modelname").hidden = !scene.model;
}

function renderCache(scene) {
  const {prefix,reused,nextToken} = event;
  const chips = (tokens,role) => asTokens(tokens,role).map(tokenChip);
  $("cacheRound").textContent = "Passo " + (stepIndex + 1) + " / " + scene.steps.length;
  $("cacheSequence").replaceChildren(...chips(prefix,"user"),element("span","cache-arrow","→"),...chips([nextToken],"assistant"));
  $("cacheBaseline").replaceChildren(...chips(prefix,"call"));
  $("cacheFresh").replaceChildren(...chips(prefix.slice(reused),"call"));
  $("cacheReused").replaceChildren(...(reused ? chips(prefix.slice(0,reused),"result") : [element("span","cache-empty","Cache inizialmente vuota")]));
  const past = scene.steps.slice(0,stepIndex + 1);
  const count = cached => past.reduce((total,s) => total + s.prefix.length - (cached ? s.reused : 0),0);
  $("baselineCount").textContent = "Token elaborati in totale · " + count(false);
  $("cachedCount").textContent = "Token elaborati in totale · " + count(true);
  $("cacheNote").textContent = reused
    ? "Il nuovo token consulta tutto il contesto. Per i token precedenti, l’attenzione legge le chiavi e i valori già in memoria."
    : "Il primo passo costa lo stesso in entrambi i casi. Il modello con cache conserva le chiavi e i valori del prompt per il passo successivo.";
}
function renderData() {
  $("conversation").replaceChildren(...state.messages.map(msg => element("div","msg " + msg.role,msg.text)));
  $("stream").replaceChildren(...state.context.map(tokenChip));
  if (event.type === "emit") $("stream").lastElementChild.classList.add("latest");
  $("probabilities").hidden = !state.candidates;
  const call = state.call;
  $("parsed").textContent = call ? call.name + "(" + Object.values(call.arguments).map(v => JSON.stringify(v)).join(", ") + ")" : "";
  $("toolname").textContent = call ? call.name : state.memory ? "Memoria" : "Tool";
  $("result").textContent = state.result || state.memory;
  $("result").className = state.result.startsWith("FAIL") ? "fail" : state.result.startsWith("PASS") ? "pass" : "";
  $("filter").hidden = !["filter","deliver"].includes(event.type);
  $("preview").textContent = $("filter").hidden ? "" : visibleText(state.generated);
  scrollToTail($("conversation"));
  scrollToTail($("stream"));
  paint($("chip"),neuralNetwork);
}

// All coordinates live in diagram space so scrolling the page also moves the packet.
function bounds(node) {
  const rect = node.getBoundingClientRect(), diagram = $("diagram").getBoundingClientRect();
  return {left:rect.left - diagram.left, right:rect.right - diagram.left,
    top:rect.top - diagram.top, bottom:rect.bottom - diagram.top,
    x:rect.left - diagram.left + rect.width / 2, y:rect.top - diagram.top + rect.height / 2};
}
function roundedLine(points) {
  let d = "M " + points[0].join(" ");
  for (let i = 1; i < points.length - 1; i++) {
    const [x,y] = points[i], [px,py] = points[i-1], [nx,ny] = points[i+1];
    const before = Math.hypot(x-px,y-py), after = Math.hypot(nx-x,ny-y);
    if (!before || !after) continue;
    const r = Math.min(12,before/2,after/2);
    d += " L " + (x+(px-x)*r/before) + " " + (y+(py-y)*r/before);
    d += " Q " + x + " " + y + " " + (x+(nx-x)*r/after) + " " + (y+(ny-y)*r/after);
  }
  return d + " L " + points.at(-1).join(" ");
}
function transferPoints(from,to) {
  const a = bounds(from), b = bounds(to);
  if (event.type === "emit") {
    const lane = $("diagram").clientHeight - 17;
    const outer = $("diagram").clientWidth - 6;
    const edge = bounds($("context")).right + 5;
    return [[a.right,a.y],[outer,a.y],[outer,lane],[edge,lane],[edge,b.y],[b.right,b.y]];
  }
  const overlapLeft = Math.max(a.left,b.left), overlapRight = Math.min(a.right,b.right);
  if (overlapLeft < overlapRight && (a.bottom <= b.top || b.bottom <= a.top)) {
    const x = (overlapLeft + overlapRight)/2;
    return b.y > a.y ? [[x,a.bottom],[x,b.top]] : [[x,a.top],[x,b.bottom]];
  }
  const right = b.x > a.x, start = right ? a.right : a.left, end = right ? b.left : b.right;
  return [[start,a.y],[(start+end)/2,a.y],[(start+end)/2,b.y],[end,b.y]];
}
function positionPacket(progress) {
  const word = event.type === "emit";
  const start = word ? currentPath.wordWidth + 2 : 0;
  const point = $("route").getPointAtLength(start + (currentPath.length - start) * progress);
  const anchor = word ? "-100%" : "-50%";
  $("packet").style.transform = "translate(" + point.x + "px," + point.y + "px) translate(" + anchor + ",-50%)";
}
function refreshPath() {
  if (!currentPath) return;
  const {from,to,progress} = currentPath;
  if (event.type === "emit") {
    const stream = bounds($("stream")), tail = bounds(to);
    $("diagram").toggleAttribute("data-tail-offscreen",tail.y < stream.top || tail.y > stream.bottom);
  }
  $("route").setAttribute("d",roundedLine(transferPoints(from,to)));
  currentPath.length = $("route").getTotalLength();
  if (!$("packet").hidden) positionPacket(progress);
}
const connections = {
  build:["screen","builder","green"], context:["builder","context","cyan"],
  send:["context","die","cyan"], emit:["die","tail","violet"],
  parse:["context","parser","amber"], execute:["parser","tool","green"],
  result:["tool","context","green"], deliver:["filter","screen","violet"]
};
function setPath() {
  if (!connections[event.type]) return;
  const [source,destination,color] = connections[event.type];
  const from = event.type === "context" && !scenes[sceneIndex].runtime ? $("screen") : $(source);
  const to = destination === "tail" ? $("stream").lastElementChild : $(destination);
  const word = event.type === "emit" ? to.textContent : "";
  $("diagram").style.setProperty("--route-color", "var(--" + color + ")");
  $("packet").className = word ? "word" : "pulse";
  $("packet").textContent = word || "";
  $("packet").hidden = false;
  $("diagram").dataset.route = event.type;
  currentPath = {from,to,progress:0,wordWidth:$("packet").offsetWidth};
  refreshPath();
}
function clearMotion() {
  cancelAnimationFrame(frame);
  busy = false;
  currentPath = null;
  $("route").removeAttribute("d");
  delete $("diagram").dataset.route;
  $("packet").hidden = true;
}

// One shared clock samples the current speed, including changes made mid-flight.
function animate(milliseconds, update, finish) {
  busy = true;
  let elapsed = 0, last = performance.now();
  update(0);
  function tick(now) {
    elapsed += (now-last)*speed;
    last = now;
    const fraction = useReducedMotion() ? 1 : Math.min(1,elapsed/milliseconds);
    update(fraction);
    if (fraction < 1) frame = requestAnimationFrame(tick);
    else finish();
  }
  frame = requestAnimationFrame(tick);
}
function settled() {
  busy = false;
  focusUnit(targets[event.type]);
  if (queued > 0) {
    queued--;
    advance();
  }
}
function travel(after) {
  setPath();
  animate(event.type === "emit" ? flightTime : flightTime * .72, t => {
    // Gentle acceleration and deceleration keep the chip readable at both ports.
    currentPath.progress = t*t*(3-2*t);
    positionPacket(currentPath.progress);
  }, () => {
    $("packet").hidden = true;
    after();
  });
}
function typeInput() {
  const line = $("conversation").lastElementChild;
  const letters = Array.from(event.text);
  line.classList.add("typing");
  animate(letters.length * streamGap * .65, t => {
    line.textContent = letters.slice(0,Math.floor(t*letters.length)).join("");
    scrollToTail($("conversation"));
  }, () => { line.classList.remove("typing"); settled(); });
}
function streamTokens(chips) {
  const gap = Math.min(streamGap, 520 / chips.length);
  const total = gap*(chips.length-1) + streamFade;
  chips.forEach(chip => chip.classList.add("t-stream-w"));
  void $("stream").offsetWidth;
  animate(total,t => {
    chips.forEach((chip,i) => chip.classList.toggle("is-in",t*total >= gap*i));
  },settled);
}
function showFilter() {
  const preview = $("preview"), marks = [];
  preview.replaceChildren();
  let hiddenRun = null;
  for (const token of state.generated) {
    if (token.role === "assistant") {
      preview.append(document.createTextNode(token.text));
      hiddenRun = null;
    } else {
      if (!hiddenRun) {
        hiddenRun = element("span","omitted","");
        marks.push(hiddenRun);
        preview.append(hiddenRun);
      }
      hiddenRun.append(document.createTextNode(token.text));
    }
  }
  animate(flightTime,t => {
    const opacity = Math.min(1,(1-t)*2);
    marks.forEach(mark => { mark.style.opacity = opacity; });
  }, () => { marks.forEach(mark => mark.remove()); settled(); });
}
function conceal(node) { node.style.visibility = "hidden"; }
function reveal(node) { node.style.visibility = ""; }
function play() {
  const tail = $("stream").lastElementChild;
  if (scenes[sceneIndex].loop && event.type === "result") {
    $("loop").firstElementChild.animate([{transform:"rotate(0turn)"},{transform:"rotate(1turn)"}],
      {duration:flightTime / speed,easing:theme.getPropertyValue("--ease-smooth-out").trim()});
  }
  switch (event.type) {
    case "input": focusUnit("ui"); return typeInput();
    case "build":
      focusUnit("builder");
      return travel(settled);
    case "context": {
      const chips = [...$("stream").children].slice(-event.tokens.length);
      chips.forEach(conceal);
      focusUnit("builder");
      return travel(() => {
        focusUnit("context");
        chips.forEach(reveal);
        streamTokens(chips);
      });
    }
    case "send":
      focusUnit("context");
      return travel(settled);
    case "emit":
      conceal(tail);
      focusUnit("model");
      return travel(() => { reveal(tail); settled(); });
    case "parse":
      conceal($("parsed"));
      focusUnit("parser");
      return travel(() => { reveal($("parsed")); settled(); });
    case "execute":
      conceal($("result"));
      focusUnit("tool");
      return travel(() => { reveal($("result")); settled(); });
    case "result": {
      const chips = [...$("stream").children].slice(-toolReply(state.result).length);
      chips.forEach(conceal);
      focusUnit("tool");
      return travel(() => { chips.forEach(reveal); settled(); });
    }
    case "filter": focusUnit("filter"); return showFilter();
    case "deliver": {
      const message = $("conversation").lastElementChild;
      conceal(message);
      focusUnit("filter");
      return travel(() => { reveal(message); settled(); });
    }
    default: settled();
  }
}
function go(scene, index, animated = true) {
  clearMotion();
  sceneIndex = scene;
  stepIndex = index;
  const selected = scenes[scene];
  state = initialState();
  for (const action of selected.steps.slice(0,index+1)) applyStep(state,action);
  event = selected.steps[index];
  chrome(selected);
  $("cacheView").hidden = event.type !== "cache";
  if (!$("cacheView").hidden) {
    renderCache(selected);
    return;
  }
  // Parser and tool results are retained DOM nodes, including across an interrupted flight.
  reveal($("parsed")); reveal($("result"));
  renderData();
  if (animated && !useReducedMotion()) play();
  else {
    setPath();
    $("packet").hidden = true;
    settled();
  }
}
function advance(animated = true) {
  if (stepIndex+1 < scenes[sceneIndex].steps.length) go(sceneIndex,stepIndex+1,animated);
  else if (sceneIndex+1 < scenes.length) go(sceneIndex+1,0,animated);
  else queued = 0;
}
function move(direction) {
  if (direction > 0) {
    if (busy) queued++;
    else advance();
    return;
  }
  queued = 0;
  if (stepIndex > 0) go(sceneIndex,stepIndex-1,false);
  else if (sceneIndex > 0) go(sceneIndex-1,scenes[sceneIndex-1].steps.length-1,false);
}
function jump(scene,index,animated = false) {
  queued = 0;
  go(scene,index,animated);
}

for (const [index,scene] of scenes.entries()) {
  const tab = element("button","tab","");
  tab.append(element("small","",pad(index+1)),document.createTextNode(scene.tab));
  tab.onclick = () => jump(index,0,true);
  $("tabs").append(tab);
}
for (const [name,p] of [["azzurro",79],["rosso",12],["verde",9]]) {
  const row = element("div","choice","");
  row.style.setProperty("--p",p + "%");
  row.append(element("span","",name),element("i","",""),element("span","",p + "%"));
  $("choices").append(row);
}
function syncSpeed() {
  $("speed").options[0].textContent = reduced.matches ? "Sistema · ridotta" : "Sistema · 1×";
  speed = Number($("speed").value) || 1;
  document.documentElement.style.setProperty("--stream-fade",streamFade/speed + "ms");
}
$("speed").onchange = syncSpeed;
reduced.addEventListener("change",syncSpeed);
syncSpeed();
$("seek").oninput = () => jump(sceneIndex,Number($("seek").value)-1);
$("reset").onclick = () => jump(sceneIndex,0,true);
$("prev").onclick = () => move(-1);
$("next").onclick = () => move(1);
document.addEventListener("keydown",e => {
  if ($("inspector").open || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key.toLowerCase() === "f") {
    e.preventDefault();
    if (!e.repeat) togglePresentation();
    return;
  }
  if (e.key === "Escape" && document.body.classList.contains("presenting")) {
    togglePresentation();
    return;
  }
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  e.preventDefault();
  if (e.repeat && e.key === "ArrowRight") {
    const steps = queued + 1;
    queued = 0;
    for (let i = 0; i < steps; i++) advance(false);
  } else move(e.key === "ArrowRight" ? 1 : -1);
});
const inspector = $("inspector");
function openInspector(title,text,returnTo = "#inspect",copyLabel = "Copia stringa") {
  // Complete any in-flight reveal before opening, and retain the return focus target.
  if (busy) jump(sceneIndex,stepIndex);
  inspector.dataset.trigger = returnTo;
  $("inspectTitle").textContent = title;
  $("raw").textContent = text;
  $("copy").textContent = copyLabel;
  $("copymsg").textContent = "";
  inspector.showModal();
  void inspector.offsetWidth;
  inspector.classList.add("is-open");
}
function closeInspector() {
  if (inspector.classList.contains("is-closing")) return;
  inspector.classList.remove("is-open");
  inspector.classList.add("is-closing");
  setTimeout(() => inspector.close(),reduced.matches ? 0 : duration("--modal-close-dur"));
}
inspector.addEventListener("cancel",e => { e.preventDefault(); closeInspector(); });
inspector.addEventListener("close",() => {
  inspector.classList.remove("is-open","is-closing");
  document.querySelector(inspector.dataset.trigger)?.focus({preventScroll:true});
});
$("inspect").onclick = () => openInspector("Context",rawText(state.context));
$("loop").onclick = () => openInspector("Ciclo dell’agente · Python",`messages = [system, request]
while True:
    reply = Llm(messages)
    messages.append(reply)
    if not reply.tool_calls:
        break

    for call in reply.tool_calls:
        result = run_tool(call)
        messages.append(result)

show(reply.text)`,"#loop","Copia codice");
$("close").onclick = closeInspector;
$("inspector").addEventListener("click", e => {
  if (e.target !== $("inspector")) return;
  const r = $("inspector").getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeInspector();
});
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("raw").textContent);
    $("copymsg").textContent = "Stringa copiata.";
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("raw"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    $("copymsg").textContent = "Testo selezionato. Usa Ctrl+C o ⌘C.";
  }
};
async function togglePresentation() {
  if (document.body.classList.contains("presenting")) {
    document.body.classList.remove("presenting");
    $("fullscreen").focus();
    return;
  }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $("diagram").requestFullscreen();
  } catch { document.body.classList.add("presenting"); }
}
$("fullscreen").onclick = togglePresentation;
new ResizeObserver(() => {
  scrollToTail($("stream"));
  scrollToTail($("conversation"));
  paint($("chip"),neuralNetwork);
  refreshPath();
}).observe($("diagram"));
$("stream").addEventListener("scroll",() => {
  if (currentPath && event.type === "emit") refreshPath();
});
go(0,0);
