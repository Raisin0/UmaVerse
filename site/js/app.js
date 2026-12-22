"use strict";

const rosterGrid = document.querySelector("#character-grid");
const rosterCount = document.querySelector("#roster-count");
const rosterStatus = document.querySelector("#roster-status");
const surpriseButton = document.querySelector("#surprise-button");
const archiveSelection = document.querySelector("#archive-selection");
const closeArchiveSelection = document.querySelector("#close-archive-selection");
const searchInput = document.querySelector("#character-search");
const characterSlotTrigger = document.querySelector("#character-slot-trigger");
const slotActionLabel = document.querySelector("#slot-action-label");
const selectionIndex = document.querySelector("#selection-index");
const selectionTitle = document.querySelector("#selection-title");
const selectedOutfit = document.querySelector("#selected-outfit");
const featuredImage = document.querySelector("#featured-image");
const outfitCount = document.querySelector("#outfit-count");
const outfitOptions = document.querySelector("#outfit-options");
const characterDetails = document.querySelector("#character-details");
const videoFrame = document.querySelector("#video-frame");
const videoPlaceholder = document.querySelector("#video-placeholder");

let characters = [];
let catalogRecords = [];
let characterGroups = new Map();
let selectedId = null;
let selectedCharacterId = null;
let surpriseRunning = false;
let youtubeApiState = "idle";
let youtubePlayer = null;
let currentVideoId = null;
let pendingVideo = null;
let videoRequestId = 0;

const OUTFIT_CATEGORY_ICON_ASSETS = Object.freeze({
  racewear: "icons.outfitCategories.racewear",
  uniform: "icons.outfitCategories.uniform",
  conceptart: "icons.outfitCategories.conceptArt",
  startingfuture: "icons.outfitCategories.startingFuture",
});

function normalizeName(value) {
  return String(value)
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function createCharacterMetadataIndex(records) {
  const byName = new Map();
  const byWebId = new Map();
  const byGameId = new Map();

  for (const record of records) {
    if (!record || record.category_label_en !== "Umamusume" || record.id == null) {
      continue;
    }

    const webId = String(record.id);
    byWebId.set(webId, record);
    if (record.game_id != null) {
      const candidates = byGameId.get(String(record.game_id)) || new Map();
      candidates.set(webId, record);
      byGameId.set(String(record.game_id), candidates);
    }

    for (const alias of [
      record.name_en,
      record.name_en_internal,
      record.name_jp,
      record.preferred_url,
    ]) {
      if (typeof alias !== "string" || !alias.trim()) {
        continue;
      }
      const key = normalizeName(alias);
      const candidates = byName.get(key) || new Map();
      candidates.set(webId, record);
      byName.set(key, candidates);
    }
  }

  return { byName, byWebId, byGameId };
}

function findCharacterMetadata(baseName, index) {
  const candidates = index.byName.get(normalizeName(baseName));
  if (!candidates || candidates.size !== 1) {
    if (candidates?.size > 1) {
      console.warn(`Character metadata name "${baseName}" is ambiguous; leaving it unlinked.`);
    }
    return null;
  }
  return candidates.values().next().value;
}

function associateOutfitMetadata(records, characterIndex) {
  const outfitsByWebId = new Map();
  for (const outfit of records) {
    if (!outfit || outfit.id == null) {
      continue;
    }

    const linkedWebId = outfit.chara_web_id ?? outfit.character_web_id;
    if (
      outfit.chara_web_id != null
      && outfit.character_web_id != null
      && String(outfit.chara_web_id) !== String(outfit.character_web_id)
    ) {
      continue;
    }

    let character = linkedWebId == null
      ? null
      : characterIndex.byWebId.get(String(linkedWebId));
    if (character && outfit.chara_game_id != null
      && String(character.game_id) !== String(outfit.chara_game_id)) {
      continue;
    }
    if (!character && linkedWebId == null && outfit.chara_game_id != null) {
      const candidates = characterIndex.byGameId.get(String(outfit.chara_game_id));
      if (candidates?.size === 1) {
        character = candidates.values().next().value;
      }
    }
    if (!character) {
      continue;
    }

    const webId = String(character.id);
    const linkedOutfits = outfitsByWebId.get(webId) || new Map();
    linkedOutfits.set(String(outfit.id), outfit);
    outfitsByWebId.set(webId, linkedOutfits);
  }

  return new Map(
    [...outfitsByWebId].map(([webId, linkedOutfits]) => [webId, [...linkedOutfits.values()]])
  );
}

async function loadOptionalRecords(path, property) {
  try {
    const response = await fetch(path);
    if (!response.ok) {
      throw new Error(`Request failed (${response.status}).`);
    }
    const payload = await response.json();
    if (!payload || !Array.isArray(payload[property])) {
      throw new Error(`Expected a "${property}" array.`);
    }
    return payload[property];
  } catch (error) {
    console.warn(`Unable to load optional metadata from ${path}.`, error);
    return [];
  }
}

function getLocalImagePath(file) {
  if (typeof file !== "string" || !file.trim()) {
    return null;
  }

  const segments = file.replace(/\\/g, "/").split("/");
  if (segments[0] !== "downloads" || segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }

  return `data/umapyoi/${segments.map((segment) => encodeURIComponent(segment)).join("/")}`;
}

function getLocalCharacterImage(record, field) {
  return getLocalImagePath(record?.image_files?.[field]?.file);
}

function setImageWithFallback(image, sources, onExhausted = null, onLoaded = null) {
  const candidates = [...new Set(sources.filter((source) => typeof source === "string" && source.trim()))];
  let index = 0;

  function loadNext() {
    if (index >= candidates.length) {
      image.onerror = null;
      image.removeAttribute("src");
      image.hidden = true;
      onExhausted?.();
      return;
    }

    image.hidden = false;
    image.onerror = loadNext;
    const source = candidates[index];
    image.onload = () => {
      image.onerror = null;
      onLoaded?.(source);
    };
    image.src = source;
    index += 1;
  }

  loadNext();
}

function setStatus(message) {
  rosterStatus.textContent = message;
  rosterStatus.hidden = false;
  rosterGrid.replaceChildren();
}

function makeCatalogRecord(entry, index) {
  const name = entry.character.trim();
  const outfitMatch = name.match(/^(.+?)\s+\(([^()]*)\)$/);
  const hasOutfitName = outfitMatch && outfitMatch[1].trim() && outfitMatch[2].trim();

  return {
    id: String(index),
    index,
    name,
    baseName: hasOutfitName ? outfitMatch[1].trim() : name,
    outfitName: hasOutfitName ? outfitMatch[2].trim() : "Original",
    data: entry,
  };
}

function renderOutfitOptions(group, selectedCharacter) {
  outfitCount.textContent = `${group.length} ${group.length === 1 ? "outfit" : "outfits"}`;
  outfitOptions.replaceChildren(...group.map((character) => {
    const recordNumber = String(character.index + 1).padStart(3, "0");
    const option = document.createElement("button");
    option.className = "outfit-option";
    option.type = "button";
    option.dataset.characterId = character.id;
    option.setAttribute("aria-pressed", String(character.id === selectedCharacter.id));
    option.setAttribute(
      "aria-label",
      `Select ${character.outfitName} outfit for ${character.baseName}, catalog record ${recordNumber}`
    );
    if (group.length === 1) {
      option.disabled = true;
    } else {
      option.addEventListener("click", () => {
        if (!surpriseRunning) {
          selectOutfit(character);
        }
      });
    }

    const thumbnail = document.createElement("img");
    thumbnail.className = "outfit-thumbnail";
    thumbnail.alt = "";
    const representativeCategory = getRepresentativeGalleryCategory(character);
    const name = document.createElement("span");
    name.className = "outfit-name";
    name.textContent = character.outfitName;

    const nameRow = document.createElement("span");
    nameRow.className = "outfit-name-row";
    const iconAsset = representativeCategory
      ? OUTFIT_CATEGORY_ICON_ASSETS[representativeCategory.key]
      : null;
    thumbnail.src = getConfiguredAsset(iconAsset || "icons.outfitCategories.uniform");
    nameRow.append(name);
    option.append(thumbnail, nameRow);
    return option;
  }));
}

function getProfileColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}

function getProfileText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function formatBirthday(data) {
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const { birth_day: day, birth_month: month } = data;
  if (!Number.isInteger(day) || day < 1 || day > 31 || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return `${months[month - 1]} ${day}`;
}

function createProfileFact(label, value, field) {
  const item = document.createElement("div");
  item.className = "character-detail";
  item.dataset.field = field;

  const name = document.createElement("span");
  name.className = "detail-label";
  name.textContent = label;

  const content = document.createElement("span");
  content.className = "detail-value";
  content.textContent = value;

  item.append(name, content);
  return item;
}

function renderCharacterProfile(character) {
  const data = character.apiCharacter;
  if (!data) {
    const empty = document.createElement("p");
    empty.className = "details-empty";
    empty.textContent = "Character profile is unavailable.";
    characterDetails.replaceChildren(empty);
    return;
  }

  const profile = document.createElement("section");
  profile.className = "character-profile";
  profile.setAttribute("aria-label", "Trainee profile");
  const mainColor = getProfileColor(data.color_main);
  const subColor = getProfileColor(data.color_sub);
  if (mainColor) {
    profile.style.setProperty("--profile-color-main", mainColor);
  }
  if (subColor) {
    profile.style.setProperty("--profile-color-sub", subColor);
  }

  const heading = document.createElement("h2");
  heading.className = "eyebrow character-profile-heading";
  heading.textContent = "Trainee Profile";

  const header = document.createElement("div");
  header.className = "character-profile-header";
  const englishName = getProfileText(data.name_en) || character.baseName;
  const icon = document.createElement("img");
  icon.className = "character-profile-icon";
  icon.alt = `${englishName} icon`;
  icon.loading = "lazy";
  setImageWithFallback(icon, [
    getLocalCharacterImage(data, "sns_icon"),
    getLocalCharacterImage(data, "thumb_img"),
    getConfiguredAsset("characters.placeholder"),
  ]);

  const identity = document.createElement("div");
  identity.className = "character-profile-identity";
  const name = document.createElement("h3");
  name.className = "character-profile-name";
  name.textContent = englishName;
  identity.append(name);

  const japaneseName = getProfileText(data.name_jp);
  if (japaneseName) {
    const japanese = document.createElement("p");
    japanese.className = "character-profile-name-jp";
    japanese.lang = "ja";
    japanese.textContent = japaneseName;
    identity.append(japanese);
  }

  const sloganText = getProfileText(data.slogan);
  if (sloganText) {
    const slogan = document.createElement("p");
    slogan.className = "character-profile-slogan";
    slogan.textContent = sloganText;
    identity.append(slogan);
  }
  header.append(icon, identity);
  profile.append(heading, header);

  const profileText = getProfileText(data.profile);
  if (profileText) {
    const description = document.createElement("p");
    description.className = "character-profile-text";
    description.textContent = profileText;
    profile.append(description);
  }

  const height = typeof data.height === "number" && Number.isFinite(data.height)
    ? `${data.height} cm`
    : getProfileText(data.height);
  const facts = [
    ["Birthday", formatBirthday(data), "birthday"],
    ["Height", height, "height"],
    ["Grade", getProfileText(data.grade), "grade"],
    ["Residence", getProfileText(data.residence), "residence"],
    ["Strengths", getProfileText(data.strengths), "strengths"],
    ["Weaknesses", getProfileText(data.weaknesses), "weaknesses"],
  ].filter(([, value]) => value);

  if (facts.length > 0) {
    const factGrid = document.createElement("div");
    factGrid.className = "character-profile-facts";
    for (const [label, value, field] of facts) {
      factGrid.append(createProfileFact(label, value, field));
    }
    profile.append(factGrid);
  }

  const additionalFacts = [
    ["Ears", getProfileText(data.ears_fact), "ears_fact"],
    ["Tail", getProfileText(data.tail_fact), "tail_fact"],
    ["Family", getProfileText(data.family_fact), "family_fact"],
  ].filter(([, value]) => value);
  if (additionalFacts.length > 0) {
    const disclosure = document.createElement("details");
    disclosure.className = "character-profile-more";
    const summary = document.createElement("summary");
    summary.textContent = "More about this character";
    const factGrid = document.createElement("div");
    factGrid.className = "character-profile-facts character-profile-extra-facts";
    for (const [label, value, field] of additionalFacts) {
      factGrid.append(createProfileFact(label, value, field));
    }
    disclosure.append(summary, factGrid);
    profile.append(disclosure);
  }

  characterDetails.replaceChildren(profile);
}

function getConfiguredAsset(path) {
  return window.siteConfig.getAsset(path);
}

function getGalleryCategories(character) {
  const gallery = Array.isArray(character.apiCharacter?.image_gallery)
    ? character.apiCharacter.image_gallery
    : [];
  return gallery.map((category) => {
    const label = typeof category?.label_en === "string" && category.label_en.trim()
      ? category.label_en.trim()
      : typeof category?.label === "string"
        ? category.label.trim()
        : "";
    const images = Array.isArray(category?.images) ? category.images : [];
    return {
      label,
      key: normalizeName(label),
      images,
      sources: images
        .map((image) => getLocalImagePath(image?.file))
        .filter(Boolean),
    };
  }).filter((category) => category.images.length > 0);
}

function getRepresentativeGalleryCategory(character) {
  const categories = getGalleryCategories(character);
  const outfitKey = normalizeName(character.outfitName);
  const exactMatches = categories.filter((category) => category.key && category.key === outfitKey);
  const mappedCategories = Object.keys(OUTFIT_CATEGORY_ICON_ASSETS).flatMap((key) => {
    const matches = categories.filter((category) => category.key === key);
    return matches.length === 1 ? matches : [];
  });
  const fallbackCategories = mappedCategories.length > 0 ? mappedCategories : categories;
  const recordIndex = Number.isInteger(character.index) && character.index >= 0
    ? character.index
    : 0;
  const fallbackCategory = fallbackCategories.length > 0
    ? fallbackCategories[recordIndex % fallbackCategories.length]
    : null;
  return exactMatches.length === 1 ? exactMatches[0] : fallbackCategory;
}

function getCharacterArtwork(character) {
  const racewear = getGalleryCategories(character)
    .find((category) => category.key === "racewear");
  const sources = racewear ? [...new Set(racewear.sources)] : [];
  return {
    sources,
    hasGallery: sources.length > 0,
  };
}

function updateArtwork(character) {
  const artwork = getCharacterArtwork(character);
  const placeholder = getConfiguredAsset("characters.placeholder");
  const hasArtwork = artwork.sources.length > 0;

  featuredImage.alt = hasArtwork
    ? `${character.baseName} Racewear artwork`
    : "Character artwork placeholder";
  setImageWithFallback(featuredImage, [...artwork.sources, placeholder]);
}

function getYouTubeVideoId(value) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const path = url.pathname.replace(/\/+$/, "") || "/";
  let videoId = null;

  if (host === "youtu.be" || host === "www.youtu.be") {
    videoId = path.split("/").filter(Boolean)[0] || null;
  } else if (host === "youtube.com" || host.endsWith(".youtube.com")) {
    if (path === "/watch") {
      videoId = url.searchParams.get("v");
    } else {
      const pathMatch = path.match(/^\/(?:shorts|embed)\/([^/]+)$/);
      videoId = pathMatch ? pathMatch[1] : null;
    }
  }

  return videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId) ? videoId : null;
}

function showVideoMessage(message) {
  videoPlaceholder.textContent = message;
  videoPlaceholder.hidden = false;
  animateUiUpdate([videoPlaceholder]);
}

function clearYouTubePlayer() {
  if (youtubePlayer) {
    youtubePlayer.destroy();
    youtubePlayer = null;
  }
  currentVideoId = null;

  const host = document.createElement("div");
  host.className = "youtube-player-host";
  videoFrame.replaceChildren(host, videoPlaceholder);
}

function youtubeErrorMessage(code) {
  if (code === 2) {
    return "This catalog entry contains an invalid YouTube video ID.";
  }
  if (code === 5) {
    return "YouTube could not play this video in the embedded player.";
  }
  if (code === 100) {
    return "This YouTube video is unavailable or private.";
  }
  if (code === 101 || code === 150) {
    return "The video owner does not allow embedded playback.";
  }
  return "This video is unavailable in the embedded player.";
}

function createYouTubePlayer(request) {
  if (!request || request.id !== videoRequestId) {
    return;
  }

  pendingVideo = null;
  const host = document.createElement("div");
  host.className = "youtube-player-host";
  host.id = `youtube-player-${request.id}`;
  videoFrame.replaceChildren(host, videoPlaceholder);

  try {
    youtubePlayer = new window.YT.Player(host.id, {
      videoId: request.videoId,
      width: "100%",
      height: "100%",
      playerVars: {
        autoplay: 0,
        playsinline: 1,
        rel: 0,
        origin: window.location.origin,
      },
      events: {
        onReady(event) {
          if (request.id !== videoRequestId) {
            event.target.destroy();
            return;
          }
          youtubePlayer = event.target;
          videoPlaceholder.hidden = true;
        },
        onError(event) {
          if (request.id !== videoRequestId) {
            return;
          }
          showVideoMessage(youtubeErrorMessage(event.data));
        },
      },
    });
    currentVideoId = request.videoId;
  } catch {
    if (request.id === videoRequestId) {
      showVideoMessage("The YouTube player could not be started.");
    }
  }
}

function loadYouTubeApi() {
  if (window.YT && window.YT.Player) {
    youtubeApiState = "ready";
    createYouTubePlayer(pendingVideo);
    return;
  }
  if (youtubeApiState === "loading") {
    return;
  }
  if (youtubeApiState === "failed") {
    pendingVideo = null;
    showVideoMessage("The YouTube player could not be loaded. Check your connection.");
    return;
  }

  youtubeApiState = "loading";
  const previousReadyCallback = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => {
    youtubeApiState = "ready";
    createYouTubePlayer(pendingVideo);
    if (typeof previousReadyCallback === "function") {
      previousReadyCallback();
    }
  };

  const script = document.createElement("script");
  script.src = "https://www.youtube.com/iframe_api";
  script.async = true;
  script.onerror = () => {
    youtubeApiState = "failed";
    if (pendingVideo && pendingVideo.id === videoRequestId) {
      pendingVideo = null;
      showVideoMessage("The YouTube player could not be loaded. Check your connection.");
    }
  };
  document.head.append(script);
}

function updateAnimationPlayer(character) {
  const animationUrl = character.data.animation_url;
  const videoId = typeof animationUrl === "string" && animationUrl.trim()
    ? getYouTubeVideoId(animationUrl)
    : null;
  if (
    videoId
    && (pendingVideo?.videoId === videoId || (youtubePlayer && currentVideoId === videoId))
  ) {
    return;
  }

  const requestId = ++videoRequestId;
  pendingVideo = null;
  clearYouTubePlayer();

  if (typeof animationUrl !== "string" || !animationUrl.trim()) {
    showVideoMessage("No animation available for this outfit.");
    return;
  }

  if (!videoId) {
    showVideoMessage("This outfit has an invalid YouTube animation URL.");
    return;
  }

  pendingVideo = { id: requestId, videoId };
  showVideoMessage("Loading YouTube player...");
  loadYouTubeApi();
}

function animateUiUpdate(elements, className = "ui-record-refresh") {
  if (document.documentElement?.dataset?.effectiveUiMotion === "off") {
    return;
  }
  for (const element of elements) {
    if (!element) continue;
    element.classList.remove(className);
    void element.offsetWidth;
    element.classList.add(className);
  }
}

function selectOutfit(character) {
  const outfitChanged = selectedId !== character.id;
  selectedId = character.id;
  selectionIndex.textContent = `CATALOG ENTRY ${String(character.index + 1).padStart(3, "0")}`;
  selectionTitle.textContent = character.baseName;
  selectedOutfit.textContent = `${character.outfitName} outfit`;
  updateArtwork(character);
  updateAnimationPlayer(character);
  if (outfitChanged) {
    animateUiUpdate([selectionTitle, selectedOutfit, selectionIndex, featuredImage]);
  }

  let selectedOption = null;
  for (const card of rosterGrid.querySelectorAll(".character-card")) {
    const active = card.dataset.characterId === selectedCharacterId;
    card.setAttribute("aria-pressed", String(active));
  }
  for (const option of outfitOptions.querySelectorAll(".outfit-option")) {
    const active = option.dataset.characterId === selectedId;
    option.setAttribute("aria-pressed", String(active));
    if (active) selectedOption = option;
  }
  if (outfitChanged && selectedOption) {
    animateUiUpdate([selectedOption], "outfit-feedback");
  }
}

function selectCharacter(character, selectedOutfit = null) {
  const group = characterGroups.get(character.groupKey) || character.entries;
  const defaultOutfit = selectedOutfit && group.some((entry) => entry.id === selectedOutfit.id)
    ? selectedOutfit
    : group.find((entry) => entry.outfitName === "Original") || group[0];
  selectedCharacterId = character.id;
  renderCharacterProfile(character);
  animateUiUpdate([characterDetails]);
  characterSlotTrigger.dataset.selected = "true";
  characterSlotTrigger.setAttribute("aria-label", `Change trainee. Selected ${character.name}.`);
  slotActionLabel.textContent = "Change Trainee";
  renderOutfitOptions(group, defaultOutfit);
  selectOutfit(defaultOutfit);
  if (archiveSelection.open) {
    archiveSelection.close();
  }
}

function openArchiveSelection() {
  searchInput.value = "";
  if (characters.length > 0) {
    renderRoster();
  }
  if (!archiveSelection.open) {
    archiveSelection.showModal();
  }
  searchInput.focus({ preventScroll: true });
}

function pickRandomRecord(excludedId) {
  const candidates = catalogRecords.filter((record) => record.id !== excludedId);
  const pool = candidates.length > 0 ? candidates : catalogRecords;
  return pool[Math.floor(Math.random() * pool.length)];
}

function pickRouletteRecord(previousRecord) {
  const differentCharacter = catalogRecords.filter(
    (record) => !previousRecord || record.groupKey !== previousRecord.groupKey
  );
  const pool = differentCharacter.length > 0
    ? differentCharacter
    : catalogRecords.filter((record) => record.id !== previousRecord?.id);
  return pool[Math.floor(Math.random() * pool.length)];
}

function completeSurprise(record, reducedMotion) {
  const character = characters.find((item) => item.id === record.groupKey);
  if (!character) {
    surpriseRunning = false;
    searchInput.disabled = false;
    surpriseButton.disabled = false;
    closeArchiveSelection.disabled = false;
    surpriseButton.textContent = "Surprise Me";
    throw new Error(`No roster character found for catalog entry ${record.index + 1}.`);
  }

  for (const card of rosterGrid.querySelectorAll(".character-card")) {
    card.classList.remove("roulette-highlight");
  }
  const selectedCard = [...rosterGrid.querySelectorAll(".character-card")]
    .find((card) => card.dataset.characterId === character.id);
  selectedCard?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "nearest" });
  selectCharacter(character, record);
  if (!reducedMotion) {
    animateUiUpdate([characterSlotTrigger], "surprise-reveal");
  }
  surpriseRunning = false;
  searchInput.disabled = false;
  surpriseButton.disabled = false;
  closeArchiveSelection.disabled = false;
  surpriseButton.textContent = "Surprise Me";
}

function surpriseMe() {
  if (surpriseRunning || catalogRecords.length === 0) {
    return;
  }

  openArchiveSelection();
  const target = pickRandomRecord(selectedId);

  const motionPreference = document.documentElement?.dataset?.effectiveUiMotion;
  const reducedMotion = motionPreference === "off"
    || (motionPreference !== "on"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (reducedMotion) {
    completeSurprise(target, true);
    return;
  }

  surpriseRunning = true;
  searchInput.disabled = true;
  surpriseButton.disabled = true;
  closeArchiveSelection.disabled = true;
  surpriseButton.textContent = "Choosing...";

  const subtleMotion = document.documentElement?.dataset?.motionIntensity === "subtle";
  const steps = Math.min(subtleMotion ? 5 : 7, catalogRecords.length);
  let step = 0;
  let previousRecord = null;

  function animateRoulette() {
    const finalStep = step === steps - 1;
    const preview = finalStep ? target : pickRouletteRecord(previousRecord);
    for (const card of rosterGrid.querySelectorAll(".character-card")) {
      card.classList.toggle("roulette-highlight", card.dataset.characterId === preview.groupKey);
    }
    previousRecord = preview;
    step += 1;

    if (finalStep) {
      window.setTimeout(() => completeSurprise(target, false), subtleMotion ? 70 : 100);
      return;
    }

    const progress = step / steps;
    const delay = (subtleMotion ? 18 : 24)
      + Math.round((subtleMotion ? 55 : 100) * progress * progress);
    window.setTimeout(animateRoulette, delay);
  }

  animateRoulette();
}

function createCharacterCard(character) {
  const card = document.createElement("button");
  card.className = "character-card";
  card.type = "button";
  card.dataset.characterId = character.id;
  card.setAttribute("aria-pressed", String(character.id === selectedCharacterId));
  card.setAttribute("aria-label", `Select ${character.name}, ${character.entries.length} outfits`);

  const portrait = document.createElement("span");
  portrait.className = "card-portrait";
  portrait.setAttribute("aria-hidden", "true");

  const image = document.createElement("img");
  image.alt = "";
  image.loading = "lazy";
  setImageWithFallback(image, [
    getLocalCharacterImage(character.apiCharacter, "thumb_img"),
    getLocalCharacterImage(character.apiCharacter, "sns_icon"),
    getConfiguredAsset("characters.placeholder"),
  ]);
  portrait.append(image);

  const info = document.createElement("span");
  info.className = "card-info";

  const name = document.createElement("span");
  name.className = "card-name";
  name.textContent = character.name;

  const label = document.createElement("span");
  label.className = "card-label";
  label.textContent = `${character.entries.length} ${character.entries.length === 1 ? "outfit" : "outfits"}`;

  info.append(name, label);
  card.append(portrait, info);
  card.addEventListener("click", () => {
    if (!surpriseRunning) {
      selectCharacter(character);
    }
  });
  return card;
}

function renderRoster() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const matches = characters.filter((character) => {
    const names = [
      character.name,
      ...character.entries.flatMap((entry) => [entry.name, entry.outfitName]),
    ];
    return names.some((name) => name.toLocaleLowerCase().includes(query));
  });

  rosterCount.textContent = `${matches.length} / ${characters.length} characters`;
  rosterStatus.hidden = true;
  rosterGrid.replaceChildren(...matches.map(createCharacterCard));

  if (matches.length === 0) {
    setStatus("No runners match that name. Try another search.");
    return;
  }

  for (const card of rosterGrid.querySelectorAll(".character-card")) {
    card.setAttribute("aria-pressed", String(card.dataset.characterId === selectedCharacterId));
  }
}

async function loadRoster() {
  try {
    const [response, characterRecords, outfitRecords] = await Promise.all([
      fetch("data/gacha_animation.json"),
      loadOptionalRecords("data/umapyoi/characters.json", "characters"),
      loadOptionalRecords("data/umapyoi/outfits.json", "outfits"),
    ]);
    if (!response.ok) {
      throw new Error(`Catalog request failed (${response.status}).`);
    }

    const data = await response.json();
    if (!Array.isArray(data) || data.some((entry) => !entry || typeof entry.character !== "string")) {
      throw new Error("The catalog must be a list of entries with character names.");
    }

    const characterIndex = createCharacterMetadataIndex(characterRecords);
    const outfitsByWebId = associateOutfitMetadata(outfitRecords, characterIndex);
    catalogRecords = data.map((entry, index) => {
      const record = makeCatalogRecord(entry, index);
      record.apiCharacter = findCharacterMetadata(record.baseName, characterIndex);
      record.groupKey = record.apiCharacter
        ? `web:${record.apiCharacter.id}`
        : `name:${normalizeName(record.baseName)}`;
      return record;
    });

    characterGroups = new Map();
    for (const record of catalogRecords) {
      const group = characterGroups.get(record.groupKey) || [];
      group.push(record);
      characterGroups.set(record.groupKey, group);
    }
    characters = [...characterGroups].map(([groupKey, entries]) => {
      const apiCharacter = entries.find((entry) => entry.apiCharacter)?.apiCharacter || null;
      return {
        id: groupKey,
        groupKey,
        name: entries[0].baseName,
        baseName: entries[0].baseName,
        entries,
        apiCharacter,
        apiOutfits: apiCharacter ? outfitsByWebId.get(String(apiCharacter.id)) || [] : [],
      };
    });

    if (characters.length === 0) {
      rosterCount.textContent = "0 characters";
      setStatus("The character catalog is empty.");
      return;
    }

    surpriseButton.disabled = false;
    selectedId = null;
    selectedCharacterId = null;
    renderRoster();
  } catch (error) {
    rosterCount.textContent = "Roster unavailable";
    surpriseButton.disabled = true;
    setStatus(`Unable to load the character catalog. ${error.message}`);
  }
}

searchInput.addEventListener("input", renderRoster);
surpriseButton.addEventListener("click", surpriseMe);
characterSlotTrigger.addEventListener("click", openArchiveSelection);
closeArchiveSelection.addEventListener("click", () => archiveSelection.close());
archiveSelection.addEventListener("click", (event) => {
  if (event.target === archiveSelection && !surpriseRunning) {
    archiveSelection.close();
  }
});
archiveSelection.addEventListener("cancel", (event) => {
  if (surpriseRunning) {
    event.preventDefault();
  }
});
window.siteConfigReady.then(loadRoster);