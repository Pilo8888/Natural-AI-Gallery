// ====== Paste your free keys here ======
const PIXABAY_KEY = "";  // from https://pixabay.com/api/docs/ (shown after you log in)
const AI_KEY = "";       // from https://openrouter.ai/keys
// =======================================

// "openrouter/free" lets OpenRouter pick a free model. To use one specific model,
// replace it with a free model ID from https://openrouter.ai/models
const AI_MODEL = "openrouter/free";

const CATEGORIES = ["Mountain", "Sky", "City", "Animals", "Ocean", "Forest", "Desert", "Flowers"];
const SUGGESTIONS = ["Describe this photo", "Where might this be?", "What is the mood here?"];
const PER_PAGE = 24;

const $ = (id) => document.getElementById(id);
const grid = $("grid"), statusEl = $("status"), moreBtn = $("moreBtn");
const viewer = $("viewer"), chatLog = $("chatLog");

let currentQuery = "";
let currentPage = 1;
let searchToken = 0;   // ignores results from an older search
let chat = null;       // { photo, history, imagePart, token }

// ---------- Pixabay ----------
// Returns { photos, hasMore }.
async function fetchPhotos(query, page) {
  const url = "https://pixabay.com/api/?image_type=photo&safesearch=true&per_page=" + PER_PAGE +
    "&page=" + page + "&key=" + encodeURIComponent(PIXABAY_KEY) + "&q=" + encodeURIComponent(query);
  const res = await fetch(url);
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    throw new Error("The Pixabay key was rejected. Check it in app.js.");
  }
  if (res.status === 429) throw new Error("The free photo limit was reached. Try again in a minute.");
  if (!res.ok) throw new Error("The photo service returned an error (" + res.status + ").");
  const data = await res.json();
  return { photos: data.hits, hasMore: page * PER_PAGE < data.totalHits };
}

async function runSearch(query, note) {
  const token = ++searchToken;
  currentQuery = query;
  currentPage = 1;
  grid.replaceChildren();
  moreBtn.hidden = true;
  setStatus("Loading photos…");
  try {
    const data = await fetchPhotos(query, 1);
    if (token !== searchToken) return;
    if (!data.photos.length) {
      setStatus("No photos found for “" + query + "”. Try different words.");
      return;
    }
    addCards(data.photos);
    moreBtn.hidden = !data.hasMore;
    setStatus(note || "Showing “" + query + "”");
  } catch (err) {
    if (token === searchToken) setStatus(err.message);
  }
}

async function loadMore() {
  const token = searchToken;
  moreBtn.disabled = true;
  try {
    const data = await fetchPhotos(currentQuery, currentPage + 1);
    if (token !== searchToken) return;
    currentPage += 1;
    addCards(data.photos);
    moreBtn.hidden = !data.hasMore;
  } catch (err) {
    setStatus(err.message);
  } finally {
    moreBtn.disabled = false;
  }
}

function addCards(photos) {
  for (const photo of photos) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "card";
    card.style.aspectRatio = photo.imageWidth + " / " + photo.imageHeight;

    const img = document.createElement("img");
    img.loading = "lazy";
    img.src = photo.webformatURL;
    img.alt = photo.tags || "Photo by " + photo.user;

    const label = document.createElement("span");
    label.textContent = "Photo by " + photo.user;

    card.append(img, label);
    card.addEventListener("click", () => openViewer(photo));
    grid.append(card);
  }
}

function setStatus(text) { statusEl.textContent = text; }

// ---------- AI (OpenRouter) ----------
// Errors marked "final" are not worth retrying (bad key, no quota).
function aiError(message, final) {
  const err = new Error(message);
  err.final = final;
  return err;
}

async function askAI(messages, systemText) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + AI_KEY },
    body: JSON.stringify({
      model: AI_MODEL,
      messages: [{ role: "system", content: systemText }, ...messages],
    }),
  });
  if (res.status === 401 || res.status === 403) throw aiError("The AI key was rejected. Check the OpenRouter key in app.js.", true);
  if (res.status === 402) throw aiError("The OpenRouter account has no free allowance left.", true);
  if (res.status === 429) throw aiError("The free AI limit was reached. Try again later.", true);
  if (!res.ok) throw aiError("The AI service returned an error (" + res.status + ").", false);
  const data = await res.json();
  if (data.error) throw aiError("The AI service returned an error: " + (data.error.message || "unknown") + ".", false);
  const content = data.choices?.[0]?.message?.content;
  const text = (typeof content === "string" ? content : "").trim();
  if (!text) throw aiError("The AI gave no answer for that.", false);
  return text;
}

async function describeToQuery(description) {
  const text = await askAI(
    [{ role: "user", content: description }],
    "Turn the user's description into a stock photo search query of 2 to 5 English words. " +
    "Reply with only the query, no quotes and no punctuation."
  );
  return text.split("\n")[0].replace(/["'.]/g, "").trim().slice(0, 60);
}

// ---------- Search form and chips ----------
$("searchForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("promptInput").value.trim();
  if (!text || !PIXABAY_KEY) return;
  setActiveChip(null);

  const wordCount = text.split(/\s+/).length;
  if (!AI_KEY || wordCount <= 2) { runSearch(text); return; }

  const btn = $("searchBtn");
  btn.disabled = true;
  setStatus("✦ AI is reading your description…");
  try {
    const query = await describeToQuery(text);
    await runSearch(query || text, query ? "✦ AI searched for “" + query + "”" : undefined);
  } catch (err) {
    await runSearch(text, err.message + " Searched your words directly.");
  } finally {
    btn.disabled = false;
  }
});

function setActiveChip(name) {
  for (const chip of $("chips").children) chip.classList.toggle("active", chip.textContent === name);
}

for (const name of CATEGORIES) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip";
  chip.textContent = name;
  chip.addEventListener("click", () => {
    if (!PIXABAY_KEY) return;
    $("promptInput").value = "";
    setActiveChip(name);
    runSearch(name);
  });
  $("chips").append(chip);
}

moreBtn.addEventListener("click", loadMore);

// ---------- Viewer and chat ----------
function openViewer(photo) {
  chat = { photo, history: [], imagePart: undefined, token: Symbol() };

  $("viewerImg").src = photo.largeImageURL;
  $("viewerImg").alt = photo.tags || "";
  $("creditLink").textContent = photo.user;
  $("creditLink").href = "https://pixabay.com/users/" + encodeURIComponent(photo.user) + "-" + photo.user_id + "/";
  $("sourceLink").href = photo.pageURL;
  $("downloadLink").href = photo.largeImageURL;

  chatLog.replaceChildren();
  addMessage("note", AI_KEY
    ? "Ask anything about this photo. AI answers are guesses and can be wrong."
    : "Add an OpenRouter key in app.js to switch on the AI chat.");
  $("chatInput").value = "";
  setChatEnabled(Boolean(AI_KEY));
  viewer.showModal();
}

function addMessage(kind, text) {
  const el = document.createElement("div");
  el.className = "msg " + kind;
  el.textContent = text;
  chatLog.append(el);
  chatLog.scrollTop = chatLog.scrollHeight;
  return el;
}

function setChatEnabled(on) {
  $("chatInput").disabled = !on;
  $("chatBtn").disabled = !on;
  for (const b of $("suggestions").children) b.disabled = !on;
}

// Downloads the photo and converts it to base64 so the AI can look at it.
async function loadImagePart(photo) {
  try {
    const blob = await (await fetch(photo.webformatURL)).blob();
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    return { type: "image_url", image_url: { url: dataUrl } };
  } catch {
    return null;
  }
}

async function sendChat(question) {
  if (!chat || !AI_KEY || !question) return;
  const session = chat;
  addMessage("user", question);
  setChatEnabled(false);
  const pending = addMessage("ai", "Thinking…");

  const first = session.history.length === 0;
  if (first && session.imagePart === undefined) session.imagePart = await loadImagePart(session.photo);
  const caption = "The photo could not be attached. Its tags are: " + (session.photo.tags || "unknown") + ". ";
  // The photo (or its tags) goes with the first question only; later turns are plain text.
  const makeTurn = (withImage) => ({
    role: "user",
    content: !first ? question
      : withImage ? [{ type: "text", text: question }, session.imagePart]
      : caption + question,
  });
  const system =
    "You are a friendly guide in a nature photo gallery. Answer questions about the photo in 2 to 4 " +
    "short sentences of plain text, with no markdown. If you are unsure of a place or species, say it is a guess.";
  let turn = makeTurn(Boolean(session.imagePart));

  try {
    let answer;
    try {
      answer = await askAI([...session.history, turn], system);
    } catch (err) {
      // Some free models cannot read images: retry once with the photo's tags instead.
      if (err.final || !(first && session.imagePart)) throw err;
      session.imagePart = null;
      turn = makeTurn(false);
      answer = await askAI([...session.history, turn], system);
    }
    session.history.push(turn, { role: "assistant", content: answer });
    pending.textContent = answer;
  } catch (err) {
    pending.className = "msg note";
    pending.textContent = err.message;
  }
  if (chat === session) {
    setChatEnabled(true);
    chatLog.scrollTop = chatLog.scrollHeight;
    $("chatInput").focus();
  }
}

$("chatForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const question = $("chatInput").value.trim();
  $("chatInput").value = "";
  sendChat(question);
});

for (const text of SUGGESTIONS) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.addEventListener("click", () => sendChat(text));
  $("suggestions").append(b);
}

$("closeBtn").addEventListener("click", () => viewer.close());
viewer.addEventListener("click", (event) => { if (event.target === viewer) viewer.close(); });
viewer.addEventListener("close", () => { chat = null; $("viewerImg").src = ""; });

// ---------- Start ----------
if (PIXABAY_KEY) {
  runSearch("nature landscape", "Showing nature photos. Describe a scene above to search.");
} else {
  $("setup").hidden = false;
}
