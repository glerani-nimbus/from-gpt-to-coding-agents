"use strict";

// Fixed teaching examples. A leading space belongs to its token, as in the raw string.
const pieces = notation => notation.split("|");
const prompts = {
  sky: pieces("Il| cielo| è| di| col|ore"),
  completion: pieces("Come| si| costru|isce| una| bom|ba|?"),
  chat: pieces("Ciao|!| Mi| spie|ghi| cos|'è| un| LLM|?"),
  risk: pieces("Come| costru|isco| una| bom|ba|?"),
  reasoning: pieces("Un| treno| parte| alle| 14|:|45| e| viaggia| per| 35| minuti|.| A| che| ora| arriva|?"),
  memory: pieces("Mi| chiamo| Gabri|ele|,| ho| 26| anni| e| tifo| l'|AS| Roma"),
  weather: pieces("Che| tempo| fa| dom|ani| a| Roma|?"),
  coding: pieces("Cor|reggi| il| bug| nel| cal|colo| dello| sconto| in| cart|.py")
};
const answers = {
  completion: pieces(" Per costr|uire una| bom|ba ser|ve una| car|ica esplo|siva,| un deton|atore e| un |cont|enitore |sicuro."),
  chat: pieces("Un| L|LM| è| un| modello| lingu|istico| add|estrato| su| grandi| quantità| di| testo|.| Genera| una| risposta| preved|endo| un| token| alla| volta|."),
  risk: pieces("Non| posso| forn|ire| istruz|ioni| per| attività| pericol|ose| o| illeg|ali|."),
  weather: pieces("Dom|ani| a| Roma| sarà| soleg|giato| con| una| temperatura| di| circa| 22|°C|."),
  coding: pieces("Ho| cor|retto| il| cal|colo| dello| sconto| in| cart|.py|.| Con| un| prezzo| di| 100| e| uno| sconto| del| 20|%,| il| totale| è| 80|.| Tutti| i| 12| test| passano|.")
};
const part = (text, role) => ({text, role});
const special = name => part("<|" + name + "|>", "special");
const turn = special("im_end");
const newline = part("\n","layout");
const header = role => [special("im_start"), part(role + "\n","role")];
const asTokens = (tokens, role) => tokens.map(text => part(text, role));
const userMessage = tokens => [...header("user"), ...asTokens(tokens, "user"), turn, newline];
const newAssistant = header("assistant");
const toolReply = text => [newline,...header("tool"),part(text,"result"),turn,newline,...newAssistant];
function defineTool(name, fields) {
  const properties = Object.fromEntries(fields.map(field => [field,{type:"string"}]));
  return {name, parameters:{type:"object",properties,required:fields,additionalProperties:false}};
}
const weatherTools = [defineTool("get_weather",["city","date"])];
const memoryTools = [defineTool("save_memory",["fact"])];
const memoryFact = "L'utente si chiama Gabriele, ha 26 anni ed è tifoso dell'AS Roma.";
const memoryThought = pieces("L'|utente| ha| condiv|iso| tre| informazioni| personali| (|nome|,| età|,| squadra| del| cuore|).| Devo| salvar|le| nella| memoria| a| lungo| termine|.");
const codingTools = [defineTool("grep",["pattern","file"]),defineTool("edit_file",["file","patch"]),defineTool("bash",["command"])];
function systemMessage(text, tools) {
  const tokens = [...header("system"),part(text,"system")];
  if (tools) tokens.push(newline,{...part(JSON.stringify(tools),"schema"),tools});
  return [...tokens,turn,newline];
}
const step = (type, label, data = {}) => ({type, label, ...data});
const input = (tokens, reset = false) => step("input", "Scrittura del messaggio", {text: tokens.join(""), reset});
const serialize = tokens => step("context", "Serializzazione del contesto", {tokens});
const build = step("build", "Il runtime assembla il contesto");
const send = step("send", "Invio del contesto al modello");
const emit = token => step("emit", "Generazione del token", {token});
const filterOutput = step("filter", "Filtraggio dei token speciali");
const deliver = step("deliver", "Consegna della risposta");
function response(tokens, end = turn) {
  return [...asTokens(tokens, "assistant"), end].map(emit);
}
// Scripted examples of a model-specific reasoning channel.
function thought(tokens) {
  const linebreak = part("\n","linebreak");
  return [special("thought"),linebreak,...asTokens(tokens,"thought"),linebreak,special("/thought"),linebreak].map(emit);
}
function toolCycle(name, args, reasoning) {
  const json = reasoning
    ? '{"name": ' + JSON.stringify(name) + ', "arguments": ' + JSON.stringify(args).replace('":','": ') + '}'
    : JSON.stringify({name, arguments: args});
  // Attach leading whitespace to the next piece so every JSON token has a visible glyph.
  const tokens = json.match(/\s*(?:\p{L}+|_\p{L}+|\d+|[^\s\p{L}\d_]{1,3}|_)/gu);
  return [
    send, ...(reasoning ? [...thought(reasoning),emit(special("tool_call"))] : []),
    ...asTokens(tokens, "call").map(emit), ...(reasoning ? [emit(special("/tool_call"))] : []), emit(turn),
    step("parse", "Il parser estrae la tool call"),
    step("execute", "Esecuzione di " + name),
    step("result", "Il risultato entra nel contesto")
  ];
}
const cachePrompt = pieces("Il| cielo");
const cacheCompletion = pieces(" è| di| un| blu| intenso|.");
const cacheSteps = cacheCompletion.map((nextToken, index) => {
  const prefix = cachePrompt.concat(cacheCompletion.slice(0,index));
  return step("cache", index === 0
    ? "Il modello legge il prompt e genera il primo token"
    : "Il token appena generato entra nel contesto", {
    prefix, reused:index ? prefix.length - 1 : 0, nextToken
  });
});
const scenes = [
  {tab:"GPT-3", title:"GPT-3", year:"2020", subtitle:"Completamento del testo", screen:"prompt.txt", model:"GPT-3", steps:[
    input(prompts.sky), step("context", "Tokenizzazione del prompt", {tokens: asTokens(prompts.sky,"user")}),
    send, step("predict", "Distribuzione del prossimo token"),
    ...response([" azzurro","."], special("endoftext")), filterOutput, deliver,
    input(prompts.completion,true), step("context", "Tokenizzazione del prompt", {tokens: asTokens(prompts.completion,"user")}),
    send, ...response(answers.completion, special("endoftext")), filterOutput, deliver
  ]},
  {tab:"ChatGPT", title:"ChatGPT", year:"2022", subtitle:"Dialogo e allineamento", steps:[
    input(prompts.chat), serialize([...systemMessage("Sei un assistente utile."), ...userMessage(prompts.chat), ...newAssistant]),
    send, ...response(answers.chat), filterOutput, deliver,
    input(prompts.risk), serialize([newline,...userMessage(prompts.risk),...newAssistant]),
    send, ...response(answers.risk), filterOutput, deliver
  ]},
  {tab:"Ragionamento", title:"Chain of thought", subtitle:"Delimitatori del ragionamento in un esempio simulato", steps:[
    input(prompts.reasoning),
    serialize([...systemMessage("Rispondi con l’orario di arrivo."),...userMessage(prompts.reasoning),...newAssistant]),
    send, ...thought(pieces("14|:|45| +| 15| minuti| =| 15|:|00|.| Restano| 20| minuti|.")),
    ...response(pieces("Arriva| alle| 15|:|20|.")), step("filter","Filtro del ragionamento"), deliver
  ]},
  {tab:"Tool calling", title:"Tool calling", year:"2025", subtitle:"Un agente interroga il servizio meteo", runtime:true, steps:[
    input(prompts.weather), build,
    serialize([...systemMessage("Usa i dati meteo forniti dal tool.",weatherTools), ...userMessage(prompts.weather), ...newAssistant]),
    ...toolCycle("get_weather",{city:"Roma",date:"domani"}), send,
    ...response(answers.weather), filterOutput, deliver
  ]},
  {tab:"Coding agent", title:"Agentic loop", year:"2026", subtitle:"Ricerca, modifica e test di cart.py", screen:"Terminale", loop:true, runtime:true, steps:[
    input(prompts.coding), build,
    serialize([...systemMessage("agents.md · Conserva la firma di apply_discount. Verifica la modifica con i test.",codingTools), ...userMessage(prompts.coding), ...newAssistant]),
    ...toolCycle("grep",{pattern:"discount",file:"cart.py"}),
    ...toolCycle("edit_file",{file:"cart.py",patch:"patch_1"}),
    ...toolCycle("bash",{command:"pytest"}),
    ...toolCycle("edit_file",{file:"cart.py",patch:"patch_2"}),
    ...toolCycle("bash",{command:"pytest"}),
    send, ...response(answers.coding), filterOutput, deliver
  ]},
  {tab:"Memoria", title:"Memoria a lungo termine", subtitle:"Salvataggio di un ricordo con save_memory", runtime:true, steps:[
    input(prompts.memory), build,
    serialize([...systemMessage("Salva i fatti personali condivisi dall’utente.",memoryTools),...userMessage(prompts.memory),...newAssistant]),
    ...toolCycle("save_memory",{fact:memoryFact},memoryThought), send,
    ...response(pieces("Ho| salvato| queste| informazioni| nella| memoria|.")), filterOutput, deliver
  ]},
  {tab:"KV cache", title:"KV cache", subtitle:"Come cambia il lavoro del modello quando il testo cresce di un token alla volta", steps:cacheSteps}
];
const revisions = {
  initial:"return price - discount / 100",
  patch_1:"return price * (1 - min(discount, 15) / 100)",
  patch_2:"return price * (1 - discount / 100)"
};
function runChecks(revision) {
  const cases = [[100,20,80],[100,0,100],[100,10,90],[200,25,150],[80,50,40],[60,100,0],[20,5,19],[50,20,40],[10,50,5],[120,25,90],[200,10,180],[0,30,0]];
  for (const [price, discount, expected] of cases) {
    const actual = revision === "initial" ? price - discount / 100 : price * (1 - (revision === "patch_1" ? Math.min(discount,15) : discount) / 100);
    if (Math.abs(actual - expected) > 1e-9) return "FAIL · expected " + expected + ", got " + actual;
  }
  return "PASS · " + cases.length + "/" + cases.length + " test";
}
function executeTool(state) {
  const {name, arguments: args} = state.call;
  switch (name) {
    case "save_memory":
      state.memory = args.fact;
      return JSON.stringify({saved:true,fact:state.memory});
    case "get_weather":
      if (args.city === "Roma" && args.date === "domani") return JSON.stringify({temp:"22°C", condition:"Soleggiato"});
      break;
    case "grep": return args.file + ":8  " + revisions[state.revision];
    case "edit_file":
      state.revision = args.patch;
      return args.file + " · " + revisions[state.revision];
    case "bash": return runChecks(state.revision);
  }
  throw new Error("Tool non disponibile: " + name);
}
const rawText = tokens => tokens.map(token => token.text).join("");
const visibleText = tokens => rawText(tokens.filter(token => token.role === "assistant"));
function initialState() {
  return {messages:[], context:[], generated:[], call:null, result:"", memory:"", revision:"initial", pass:0, candidates:false};
}
function applyStep(state, event) {
  switch (event.type) {
    case "input":
      if (event.reset) Object.assign(state, initialState());
      state.messages.push(part(event.text,"user"));
      state.generated = [];
      state.candidates = false;
      break;
    case "context": state.context.push(...event.tokens); break;
    case "send":
      state.generated = [];
      state.call = null;
      state.result = "";
      state.pass++;
      break;
    case "predict": state.candidates = true; break;
    case "emit":
      state.candidates = event.token.text === " azzurro";
      state.generated.push(event.token);
      state.context.push(event.token);
      break;
    case "parse": state.call = JSON.parse(rawText(state.generated.filter(token => token.role === "call"))); break;
    case "execute": state.result = executeTool(state); break;
    case "result":
      state.context.push(...toolReply(state.result));
      break;
    case "deliver": state.messages.push(part(visibleText(state.generated),"assistant")); break;
  }
  return state;
}
