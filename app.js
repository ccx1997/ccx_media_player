(() => {
  const DB_NAME = "local-media-player";
  const DB_VERSION = 1;
  const STORE_NAME = "recent-directories";
  const LRCLIB_SEARCH_URL = "https://lrclib.net/api/search";
  const MAINLAND_LYRICS_SEARCH_URL = "/api/lyrics/search";
  const VOLUME_STORAGE_KEY = "local-media-player-volume";
  const MUTED_STORAGE_KEY = "local-media-player-muted";
  const GLOBAL_LYRIC_HINT_KEY = "local-media-player-global-lyric-hint";
  const TRACK_LYRIC_HINTS_KEY = "local-media-player-track-lyric-hints";
  const AUDIOBOOK_PROGRESS_KEY = "local-media-player-audiobook-progress";
  const TTS_ENGINE_KEY = "local-media-player-tts-engine";
  const TTS_VOICE_KEY = "local-media-player-tts-voice";
  const TTS_RATE_KEY = "local-media-player-tts-rate";
  const TTS_DEFAULT_VERSION_KEY = "local-media-player-tts-default-version";
  const TTS_DEFAULT_VERSION = "edge-xiaoxiao-100";
  const LOCAL_SHARE_SAMPLE_LIMIT = 24;
  const LYRIC_SEARCH_TIMEOUT_MS = 12000;
  const LYRIC_SEARCH_BATCH_SIZE = 2;
  const CJK_VARIANT_PAIRS = [
    ["张", "張"], ["国", "國"], ["荣", "榮"], ["风", "風"],
    ["爱", "愛"], ["会", "會"], ["为", "為"], ["乐", "樂"],
    ["后", "後"], ["过", "過"], ["还", "還"], ["这", "這"],
    ["里", "裡"], ["梦", "夢"], ["时", "時"], ["间", "間"],
    ["点", "點"], ["无", "無"], ["飞", "飛"], ["听", "聽"],
    ["说", "說"], ["刘", "劉"], ["陈", "陳"], ["邓", "鄧"],
    ["赵", "趙"], ["吴", "吳"], ["黄", "黃"], ["杨", "楊"],
    ["萧", "蕭"], ["罗", "羅"], ["谭", "譚"], ["郑", "鄭"],
    ["叶", "葉"], ["许", "許"], ["关", "關"], ["孙", "孫"],
    ["马", "馬"], ["龙", "龍"], ["华", "華"], ["杰", "傑"],
    ["伦", "倫"], ["凤", "鳳"], ["兰", "蘭"],
  ];
  const SIMPLIFIED_TO_TRADITIONAL = new Map(CJK_VARIANT_PAIRS);
  const TRADITIONAL_TO_SIMPLIFIED = new Map(
    CJK_VARIANT_PAIRS.map(([simplified, traditional]) => [traditional, simplified]),
  );

  const AUDIO_EXTENSIONS = new Set([
    "aac",
    "aiff",
    "alac",
    "flac",
    "m4a",
    "mp3",
    "oga",
    "ogg",
    "opus",
    "wav",
    "webm",
  ]);
  const VIDEO_EXTENSIONS = new Set([
    "avi",
    "m4v",
    "mkv",
    "mov",
    "mp4",
    "mpeg",
    "mpg",
    "ogv",
    "webm",
  ]);
  const LYRIC_EXTENSIONS = new Set(["lrc", "txt"]);
  const SKIPPED_DIRECTORIES = new Set([
    ".git",
    ".svn",
    ".hg",
    ".DS_Store",
    "node_modules",
  ]);

  const els = {
    audioPlayer: document.querySelector("#audioPlayer"),
    audioStage: document.querySelector("#audioStage"),
    audiobookLibraryForm: document.querySelector("#audiobookLibraryForm"),
    audiobookList: document.querySelector("#audiobookList"),
    audiobookPathInput: document.querySelector("#audiobookPathInput"),
    audiobookTitleInput: document.querySelector("#audiobookTitleInput"),
    clearRecentButton: document.querySelector("#clearRecentButton"),
    currentTimeLabel: document.querySelector("#currentTimeLabel"),
    durationTimeLabel: document.querySelector("#durationTimeLabel"),
    emptyPlayer: document.querySelector("#emptyPlayer"),
    fallbackFileInput: document.querySelector("#fallbackFileInput"),
    globalLyricHint: document.querySelector("#globalLyricHint"),
    lanAddress: document.querySelector("#lanAddress"),
    librarySummary: document.querySelector("#librarySummary"),
    lyricsStatus: document.querySelector("#lyricsStatus"),
    lyricsView: document.querySelector("#lyricsView"),
    mediaFrame: document.querySelector("#mediaFrame"),
    mediaList: document.querySelector("#mediaList"),
    muteButton: document.querySelector("#muteButton"),
    nextButton: document.querySelector("#nextButton"),
    permissionStatus: document.querySelector("#permissionStatus"),
    pickDirectoryButton: document.querySelector("#pickDirectoryButton"),
    playPauseButton: document.querySelector("#playPauseButton"),
    previousButton: document.querySelector("#previousButton"),
    recentList: document.querySelector("#recentList"),
    regenerateChapterButton: document.querySelector("#regenerateChapterButton"),
    reloadLyricsButton: document.querySelector("#reloadLyricsButton"),
    searchInput: document.querySelector("#searchInput"),
    seekSlider: document.querySelector("#seekSlider"),
    serverLibraryForm: document.querySelector("#serverLibraryForm"),
    serverPathInput: document.querySelector("#serverPathInput"),
    sleepTimerAfterCurrentButton: document.querySelector("#sleepTimerAfterCurrentButton"),
    sleepTimerCancelButton: document.querySelector("#sleepTimerCancelButton"),
    sleepTimerCustomForm: document.querySelector("#sleepTimerCustomForm"),
    sleepTimerDetails: document.querySelector("#sleepTimerDetails"),
    sleepTimerLabel: document.querySelector("#sleepTimerLabel"),
    sleepTimerMinutes: document.querySelector("#sleepTimerMinutes"),
    sleepTimerPresetButtons: document.querySelectorAll("[data-sleep-minutes]"),
    sleepTimerStatus: document.querySelector("#sleepTimerStatus"),
    sleepTimerTrigger: document.querySelector("#sleepTimerTrigger"),
    trackLyricHint: document.querySelector("#trackLyricHint"),
    trackPath: document.querySelector("#trackPath"),
    trackTitle: document.querySelector("#trackTitle"),
    textPanelTitle: document.querySelector("#textPanelTitle"),
    ttsEngineSelect: document.querySelector("#ttsEngineSelect"),
    ttsRateSelect: document.querySelector("#ttsRateSelect"),
    ttsVoiceSelect: document.querySelector("#ttsVoiceSelect"),
    contentModeButtons: document.querySelectorAll("[data-content-mode]"),
    typeSegments: document.querySelectorAll("[data-filter]"),
    modeSegments: document.querySelectorAll("[data-mode]"),
    videoPlayer: document.querySelector("#videoPlayer"),
    volumeSlider: document.querySelector("#volumeSlider"),
    visibleCount: document.querySelector("#visibleCount"),
  };

  const state = {
    activeItem: null,
    activeMedia: null,
    activeUrl: "",
    canWrite: false,
    db: null,
    filteredItems: [],
    globalLyricHint: "",
    isSeeking: false,
    lanAddress: "",
    lanUrl: "",
    serverPort: "",
    lyricLines: [],
    lyricLoading: false,
    lyricRequestId: 0,
    lyricType: "none",
    mediaItems: [],
    playbackMode: "sequence",
    rootHandle: null,
    rootName: "",
    searchText: "",
    serverCanManage: false,
    serverDirectories: [],
    serverModeAvailable: false,
    sourceKind: "empty",
    selectedType: "all",
    sleepTimerDeadline: 0,
    sleepTimerIntervalId: 0,
    sleepTimerMode: "off",
    pendingLocalShareRecordId: "",
    syncedLyricIndex: -1,
    trackLyricHints: {},
    activeServerDirectory: null,
    activeUrlIsObject: false,
    audiobookBooks: [],
    audiobookCanManage: false,
    audiobookProgress: {},
    contentMode: "media",
    activeAudiobook: null,
    ttsCapabilities: null,
    lastProgressSave: 0,
    lyricsHandles: new Map(),
  };

  const collator = new Intl.Collator("zh-CN", {
    numeric: true,
    sensitivity: "base",
  });

  init();

  async function init() {
    bindEvents();
    restoreVolumePreference();
    restoreLyricHints();
    restoreAudiobookProgress();
    updateLanAddress();
    showEmptyPlayer();
    setPlaybackButtons();
    updatePlaybackControls();

    if (!("showDirectoryPicker" in window)) {
      setPermissionStatus("当前浏览器可选择文件，无法缓存目录或写入歌词");
    }

    await Promise.all([
      refreshServerDirectories(),
      refreshAudiobooks(),
      refreshTtsCapabilities(),
    ]);

    if (!("indexedDB" in window)) {
      setPermissionStatus("当前浏览器不支持目录缓存");
      await renderRecentDirectories();
      return;
    }

    try {
      state.db = await openDatabase();
      await renderRecentDirectories();
    } catch (error) {
      console.error(error);
      setPermissionStatus("目录缓存初始化失败");
    }
  }

  function bindEvents() {
    els.contentModeButtons.forEach((button) => {
      button.addEventListener("click", () => setContentMode(button.dataset.contentMode));
    });
    els.pickDirectoryButton.addEventListener("click", pickDirectory);
    els.fallbackFileInput.addEventListener("change", () => {
      openFallbackFiles(els.fallbackFileInput.files);
      els.fallbackFileInput.value = "";
    });
    els.serverLibraryForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      await addServerDirectory();
    });
    els.audiobookLibraryForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      await addAudiobook();
    });
    els.audiobookList.addEventListener("click", async (event) => {
      const removeButton = event.target.closest("[data-remove-audiobook-id]");
      if (removeButton) {
        await removeAudiobook(removeButton.dataset.removeAudiobookId);
        return;
      }
      const bookButton = event.target.closest("[data-audiobook-id]");
      if (!bookButton) return;
      const book = state.audiobookBooks.find((item) => item.id === bookButton.dataset.audiobookId);
      if (book) await openAudiobook(book);
    });
    els.clearRecentButton.addEventListener("click", clearRecentDirectories);
    els.globalLyricHint.addEventListener("input", () => {
      state.globalLyricHint = normalizeHintText(els.globalLyricHint.value);
      savePlaybackPreference(GLOBAL_LYRIC_HINT_KEY, state.globalLyricHint);
    });
    els.trackLyricHint.addEventListener("input", () => {
      if (!state.activeItem) return;
      const key = getTrackHintKey(state.activeItem);
      const value = normalizeHintText(els.trackLyricHint.value);
      if (value) {
        state.trackLyricHints[key] = value;
      } else {
        delete state.trackLyricHints[key];
      }
      saveTrackLyricHints();
    });
    els.searchInput.addEventListener("input", () => {
      state.searchText = els.searchInput.value.trim().toLowerCase();
      applyFilters();
    });

    els.mediaList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-media-id]");
      if (!button) return;
      const item = state.mediaItems.find((entry) => entry.id === button.dataset.mediaId);
      if (item) playItem(item, { autoplay: true });
    });
    els.ttsEngineSelect.addEventListener("change", () => {
      renderTtsVoiceOptions();
      savePlaybackPreference(TTS_ENGINE_KEY, els.ttsEngineSelect.value);
      savePlaybackPreference(TTS_VOICE_KEY, els.ttsVoiceSelect.value);
    });
    els.ttsVoiceSelect.addEventListener("change", () => {
      savePlaybackPreference(TTS_VOICE_KEY, els.ttsVoiceSelect.value);
    });
    els.ttsRateSelect.addEventListener("change", () => {
      savePlaybackPreference(TTS_RATE_KEY, els.ttsRateSelect.value);
    });
    els.regenerateChapterButton.addEventListener("click", async () => {
      if (!state.activeItem?.isAudiobook) return;
      await playItem(state.activeItem, { autoplay: true, forceSynthesis: true });
    });

    els.recentList.addEventListener("change", async (event) => {
      const checkbox = event.target.closest("[data-server-share-id]");
      if (checkbox) {
        await updateServerDirectorySharing(checkbox.dataset.serverShareId, checkbox.checked);
        return;
      }

      const localCheckbox = event.target.closest("[data-local-share-id]");
      if (localCheckbox) {
        await updateLocalDirectorySharing(
          localCheckbox.dataset.localShareId,
          localCheckbox.checked,
        );
      }
    });

    els.recentList.addEventListener("click", async (event) => {
      if (event.target.closest("[data-server-share-id],[data-local-share-id]")) return;

      const removeServerButton = event.target.closest("[data-remove-server-recent-id]");
      if (removeServerButton) {
        await removeServerRecentDirectory(removeServerButton.dataset.removeServerRecentId);
        return;
      }

      const removeLocalButton = event.target.closest("[data-remove-local-recent-id]");
      if (removeLocalButton) {
        await removeLocalRecentDirectory(removeLocalButton.dataset.removeLocalRecentId);
        return;
      }

      const serverButton = event.target.closest("[data-server-recent-id]");
      if (serverButton) {
        const record = state.serverDirectories.find(
          (entry) => entry.id === serverButton.dataset.serverRecentId,
        );
        if (record) await openServerDirectory(record);
        return;
      }

      const localButton = event.target.closest("[data-local-recent-id]");
      if (!localButton || !state.db) return;
      const record = await getDirectoryRecord(localButton.dataset.localRecentId);
      if (record?.handle) {
        await openDirectory(record.handle, { persist: true });
      }
    });

    els.typeSegments.forEach((button) => {
      button.addEventListener("click", () => {
        state.selectedType = button.dataset.filter;
        els.typeSegments.forEach((segment) => {
          segment.classList.toggle("active", segment === button);
        });
        applyFilters();
      });
    });

    els.modeSegments.forEach((button) => {
      button.addEventListener("click", () => {
        state.playbackMode = button.dataset.mode;
        els.modeSegments.forEach((segment) => {
          segment.classList.toggle("active", segment === button);
        });
      });
    });

    els.previousButton.addEventListener("click", playPrevious);
    els.playPauseButton.addEventListener("click", togglePlayPause);
    els.nextButton.addEventListener("click", () => playNext({ auto: false }));
    els.muteButton.addEventListener("click", toggleMute);
    els.sleepTimerPresetButtons.forEach((button) => {
      button.addEventListener("click", () => {
        scheduleSleepTimer(Number(button.dataset.sleepMinutes));
      });
    });
    els.sleepTimerCustomForm.addEventListener("submit", (event) => {
      event.preventDefault();
      scheduleSleepTimer(Number(els.sleepTimerMinutes.value));
    });
    els.sleepTimerAfterCurrentButton.addEventListener("click", scheduleSleepAfterCurrent);
    els.sleepTimerCancelButton.addEventListener("click", () => cancelSleepTimer());
    document.addEventListener("click", (event) => {
      if (els.sleepTimerDetails.open && !els.sleepTimerDetails.contains(event.target)) {
        els.sleepTimerDetails.open = false;
      }
    });
    els.volumeSlider.addEventListener("input", () => {
      setVolume(Number(els.volumeSlider.value), { persist: true });
    });
    els.seekSlider.addEventListener("input", () => {
      state.isSeeking = true;
      els.currentTimeLabel.textContent = formatClock(Number(els.seekSlider.value));
    });
    els.seekSlider.addEventListener("change", commitSeek);
    els.seekSlider.addEventListener("pointerup", commitSeek);
    els.reloadLyricsButton.addEventListener("click", redownloadActiveLyrics);
    els.mediaFrame.addEventListener("click", (event) => {
      // Playback updates replace the button SVG; composedPath keeps the original control chain.
      const clickedControl = event.composedPath().some(
        (node) => node instanceof Element && node.matches("button,input"),
      );
      if (!state.activeItem || clickedControl) return;
      togglePlayPause();
    });

    [els.audioPlayer, els.videoPlayer].forEach((player) => {
      player.addEventListener("ended", handleMediaEnded);
      player.addEventListener("timeupdate", () => {
        updateSyncedLyrics();
        updatePlaybackControls();
        saveAudiobookProgress();
      });
      player.addEventListener("loadedmetadata", () => {
        if (!state.activeItem || player !== state.activeMedia) return;
        state.activeItem.duration = Number.isFinite(player.duration)
          ? player.duration
          : null;
        updateDurationInList(state.activeItem);
        restoreActiveAudiobookPosition();
        updatePlaybackControls();
      });
      player.addEventListener("durationchange", updatePlaybackControls);
      player.addEventListener("canplay", updatePlaybackControls);
      player.addEventListener("error", () => {
        if (player !== state.activeMedia) return;
        setPermissionStatus("媒体格式无法播放或文件不可读");
        updatePlaybackControls();
      });
      player.addEventListener("play", updatePlaybackControls);
      player.addEventListener("pause", () => {
        saveAudiobookProgress({ force: true });
        updatePlaybackControls();
      });
      player.addEventListener("volumechange", updateVolumeControls);
    });
  }

  function setContentMode(mode) {
    const nextMode = mode === "audiobook" ? "audiobook" : "media";
    if (state.contentMode === nextMode) return;
    state.contentMode = nextMode;
    document.body.classList.toggle("audiobook-mode", nextMode === "audiobook");
    els.contentModeButtons.forEach((button) => {
      button.classList.toggle("active", button.dataset.contentMode === nextMode);
    });
    els.textPanelTitle.textContent = nextMode === "audiobook" ? "正文" : "歌词";
    els.searchInput.placeholder = nextMode === "audiobook" ? "搜索章节" : "搜索媒体";
    els.searchInput.value = "";
    state.searchText = "";

    state.activeItem = null;
    state.activeAudiobook = null;
    state.mediaItems = [];
    state.filteredItems = [];
    state.rootName = "";
    state.sourceKind = "empty";
    clearActiveUrl();
    stopPlayers();
    clearLyrics(nextMode === "audiobook" ? "请选择一本有声书" : "暂无歌词");
    showEmptyPlayer();
    renderMediaList();
    updateLibrarySummary();
    renderAudiobookList();
  }

  async function refreshAudiobooks() {
    try {
      const response = await fetch("/api/audiobooks", {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        state.audiobookBooks = [];
        renderAudiobookList();
        return;
      }
      const payload = await readApiPayload(response);
      state.audiobookBooks = payload.books || [];
      state.audiobookCanManage = Boolean(payload.canManage);
      renderAudiobookList();
    } catch (error) {
      console.warn("有声书架载入失败", error);
      state.audiobookBooks = [];
      renderAudiobookList();
    }
  }

  function renderAudiobookList() {
    els.audiobookList.innerHTML = "";
    if (!state.audiobookBooks.length) {
      const empty = document.createElement("div");
      empty.className = "recent-empty";
      empty.textContent = "尚未导入有声书";
      els.audiobookList.append(empty);
      return;
    }

    state.audiobookBooks.forEach((book) => {
      const row = document.createElement("div");
      row.className = "recent-item server";
      row.classList.toggle("active", state.activeAudiobook?.id === book.id);

      const button = document.createElement("button");
      button.type = "button";
      button.className = "recent-main";
      button.dataset.audiobookId = book.id;
      const name = document.createElement("span");
      name.className = "recent-name";
      name.textContent = book.title;
      const meta = document.createElement("span");
      meta.className = "recent-date";
      const current = state.audiobookProgress[`${book.id}:current`];
      meta.textContent = current
        ? `${book.chapterCount} 章 · 有续播进度`
        : `${book.chapterCount} 章`;
      button.append(name, meta);
      row.append(button);

      if (book.canManage) {
        const actions = document.createElement("span");
        actions.className = "recent-actions";
        const remove = createRecentRemoveButton("audiobook", book);
        actions.append(remove);
        row.append(actions);
      }
      els.audiobookList.append(row);
    });
  }

  async function addAudiobook() {
    const path = els.audiobookPathInput.value.trim();
    if (!path) {
      setPermissionStatus("请输入小说正文目录路径");
      return;
    }
    try {
      setPermissionStatus("正在扫描小说章节...");
      const response = await fetch("/api/audiobooks", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          path,
          title: els.audiobookTitleInput.value.trim(),
          shared: true,
        }),
      });
      const payload = await readApiPayload(response);
      if (!response.ok) throw new Error(payload.error || "导入失败");
      els.audiobookPathInput.value = "";
      els.audiobookTitleInput.value = "";
      await refreshAudiobooks();
      await openAudiobook(payload.book);
      setPermissionStatus(`已导入《${payload.book.title}》`);
    } catch (error) {
      console.error(error);
      setPermissionStatus(error.message || "有声书导入失败");
    }
  }

  async function removeAudiobook(id) {
    const book = state.audiobookBooks.find((item) => item.id === id);
    if (!book) return;
    if (!window.confirm(`从书架移除《${book.title}》？原小说文件和已生成音频不会被删除。`)) {
      return;
    }
    try {
      const response = await fetch(`/api/audiobooks/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      const payload = await readApiPayload(response);
      if (!response.ok) throw new Error(payload.error || "移除失败");
      if (state.activeAudiobook?.id === id) {
        state.activeAudiobook = null;
        state.activeItem = null;
        state.mediaItems = [];
        state.filteredItems = [];
        clearActiveUrl();
        stopPlayers();
        showEmptyPlayer();
        clearLyrics("请选择一本有声书");
        renderMediaList();
      }
      await refreshAudiobooks();
      setPermissionStatus("已从书架移除，原小说文件未删除");
    } catch (error) {
      console.error(error);
      setPermissionStatus(error.message || "移除有声书失败");
    }
  }

  async function openAudiobook(book) {
    try {
      setPermissionStatus("正在整理章节...");
      state.activeAudiobook = book;
      state.activeServerDirectory = null;
      state.rootHandle = null;
      state.rootName = book.title;
      state.sourceKind = "audiobook";
      state.activeItem = null;
      state.mediaItems = [];
      state.filteredItems = [];
      clearActiveUrl();
      stopPlayers();
      showEmptyPlayer();
      clearLyrics("请选择章节开始朗读");
      renderAudiobookList();
      renderMediaList();

      const response = await fetch(
        `/api/audiobooks/${encodeURIComponent(book.id)}/chapters`,
        { headers: { Accept: "application/json" } },
      );
      const payload = await readApiPayload(response);
      if (!response.ok) throw new Error(payload.error || "章节载入失败");
      state.activeAudiobook = payload.book || book;
      state.rootName = state.activeAudiobook.title;
      state.mediaItems = (payload.chapters || []).map((chapter, index) =>
        toAudiobookChapter(state.activeAudiobook, chapter, index),
      );
      applyFilters();
      updateLibrarySummary();
      renderAudiobookList();
      setPermissionStatus(
        `已载入 ${state.mediaItems.length} 章；首次播放会生成并缓存语音`,
      );
    } catch (error) {
      console.error(error);
      setPermissionStatus(error.message || "有声书载入失败");
    }
  }

  function toAudiobookChapter(book, chapter, index) {
    const progress = state.audiobookProgress[`${book.id}:${chapter.id}`] || {};
    return {
      ...chapter,
      baseName: chapter.title,
      duration: Number(progress.duration) || null,
      extension: "tts",
      folderPath: chapter.part,
      id: `audiobook:${book.id}:${chapter.id}`,
      isAudiobook: true,
      audiobookBookId: book.id,
      audiobookChapterId: chapter.id,
      name: chapter.title,
      path: chapter.path,
      sequenceIndex: index,
      source: "server",
      type: "audio",
    };
  }

  async function refreshTtsCapabilities() {
    try {
      const response = await fetch("/api/tts/capabilities", {
        headers: { Accept: "application/json" },
      });
      const payload = await readApiPayload(response);
      if (!response.ok) throw new Error(payload.error || "TTS 配置读取失败");
      state.ttsCapabilities = payload;
      renderTtsEngineOptions();
    } catch (error) {
      console.warn(error);
      state.ttsCapabilities = { engines: [], defaultEngine: "", defaultVoice: "" };
      renderTtsEngineOptions();
    }
  }

  function renderTtsEngineOptions() {
    const capabilities = state.ttsCapabilities || { engines: [] };
    const shouldApplyDefaults =
      readPlaybackPreference(TTS_DEFAULT_VERSION_KEY) !== TTS_DEFAULT_VERSION;
    const preferred = shouldApplyDefaults ? "" : readPlaybackPreference(TTS_ENGINE_KEY);
    els.ttsEngineSelect.innerHTML = "";
    capabilities.engines.forEach((engine) => {
      const option = document.createElement("option");
      option.value = engine.id;
      option.textContent = engine.available ? engine.name : `${engine.name}（未安装）`;
      option.disabled = !engine.available;
      els.ttsEngineSelect.append(option);
    });
    const selected = capabilities.engines.find(
      (engine) => engine.available && engine.id === preferred,
    );
    els.ttsEngineSelect.value = selected?.id || capabilities.defaultEngine || "";
    renderTtsVoiceOptions();
    const savedRate = shouldApplyDefaults
      ? Number.NaN
      : Number(readPlaybackPreference(TTS_RATE_KEY));
    if ([0.8, 0.9, 1, 1.2, 1.4].includes(savedRate)) {
      els.ttsRateSelect.value = String(savedRate);
    } else {
      els.ttsRateSelect.value = String(capabilities.defaultRate || 1);
    }
    if (shouldApplyDefaults) {
      savePlaybackPreference(TTS_ENGINE_KEY, els.ttsEngineSelect.value);
      savePlaybackPreference(TTS_VOICE_KEY, els.ttsVoiceSelect.value);
      savePlaybackPreference(TTS_RATE_KEY, els.ttsRateSelect.value);
      savePlaybackPreference(TTS_DEFAULT_VERSION_KEY, TTS_DEFAULT_VERSION);
    }
  }

  function renderTtsVoiceOptions() {
    const engine = state.ttsCapabilities?.engines?.find(
      (item) => item.id === els.ttsEngineSelect.value,
    );
    const shouldApplyDefaults =
      readPlaybackPreference(TTS_DEFAULT_VERSION_KEY) !== TTS_DEFAULT_VERSION;
    const preferred = shouldApplyDefaults ? "" : readPlaybackPreference(TTS_VOICE_KEY);
    els.ttsVoiceSelect.innerHTML = "";
    (engine?.voices || []).forEach((voice) => {
      const option = document.createElement("option");
      option.value = voice.id;
      option.textContent = voice.name;
      els.ttsVoiceSelect.append(option);
    });
    const voices = engine?.voices || [];
    const available = voices.some((voice) => voice.id === preferred);
    const engineDefault = voices.some(
      (voice) => voice.id === state.ttsCapabilities?.defaultVoice,
    )
      ? state.ttsCapabilities.defaultVoice
      : voices[0]?.id || "";
    els.ttsVoiceSelect.value = available ? preferred : engineDefault;
  }

  function getTtsSettings() {
    return {
      engine: els.ttsEngineSelect.value,
      voice: els.ttsVoiceSelect.value,
      rate: Number(els.ttsRateSelect.value) || 1,
    };
  }

  function getTtsSignature() {
    const settings = getTtsSettings();
    return `${settings.engine}:${settings.voice}:${settings.rate}`;
  }

  function restoreAudiobookProgress() {
    try {
      const value = JSON.parse(readPlaybackPreference(AUDIOBOOK_PROGRESS_KEY) || "{}");
      state.audiobookProgress = value && typeof value === "object" ? value : {};
    } catch (error) {
      state.audiobookProgress = {};
    }
  }

  function saveAudiobookProgress(options = {}) {
    const item = state.activeItem;
    const player = state.activeMedia;
    if (!item?.isAudiobook || !player || !Number.isFinite(player.currentTime)) return;
    const now = Date.now();
    if (!options.force && now - state.lastProgressSave < 2000) return;
    state.lastProgressSave = now;
    const bookId = item.audiobookBookId;
    state.audiobookProgress[`${bookId}:${item.audiobookChapterId}`] = {
      time: player.currentTime,
      duration: Number.isFinite(player.duration) ? player.duration : item.duration || 0,
      updated: now,
    };
    state.audiobookProgress[`${bookId}:current`] = item.audiobookChapterId;
    savePlaybackPreference(AUDIOBOOK_PROGRESS_KEY, JSON.stringify(state.audiobookProgress));
  }

  function restoreActiveAudiobookPosition() {
    const item = state.activeItem;
    const player = state.activeMedia;
    if (!item?.isAudiobook || !player || item.resumeApplied) return;
    item.resumeApplied = true;
    const progress =
      state.audiobookProgress[`${item.audiobookBookId}:${item.audiobookChapterId}`];
    const time = Number(progress?.time);
    if (Number.isFinite(time) && time > 3 && time < player.duration - 5) {
      player.currentTime = time;
      setPermissionStatus(`已从 ${formatClock(time)} 继续朗读`);
    }
  }

  async function pickDirectory() {
    if (state.serverModeAvailable && state.serverCanManage) {
      const handledByServer = await pickServerDirectoryFromSystem({ shared: true });
      if (handledByServer) return;
    }

    if (!("showDirectoryPicker" in window)) {
      setPermissionStatus("请选择音频/视频文件");
      els.fallbackFileInput.click();
      return;
    }

    try {
      const handle = await window.showDirectoryPicker({
        id: "local-media-player",
        mode: "readwrite",
      });
      await openDirectory(handle, { persist: true });
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.error(error);
        setPermissionStatus("目录选择失败");
      }
    }
  }

  async function openDirectory(handle, options = {}) {
    try {
      setPermissionStatus("正在请求目录权限...");
      const permission = await requestBestPermission(handle);
      if (!permission.read) {
        setPermissionStatus("未获得目录读取权限");
        return;
      }

      state.canWrite = permission.write;
      state.activeServerDirectory = null;
      state.rootHandle = handle;
      state.rootName = handle.name;
      state.sourceKind = "browser";
      state.mediaItems = [];
      state.filteredItems = [];
      state.lyricsHandles = new Map();
      state.activeItem = null;
      clearActiveUrl();
      stopPlayers();
      clearLyrics("暂无歌词");
      showEmptyPlayer();
      renderMediaList();

      setPermissionStatus("正在扫描媒体...");
      const result = await scanDirectory(handle);
      state.mediaItems = result.mediaItems.sort((a, b) => collator.compare(a.path, b.path));
      state.lyricsHandles = result.lyricsHandles;
      attachLyricsToMediaItems();

      applyFilters();
      updateLibrarySummary();
      setPermissionStatus(
        state.canWrite ? "目录已缓存，可下载歌词" : "目录只读，歌词无法自动写入",
      );

      if (options.persist && state.db) {
        await saveDirectoryRecord(handle, state.mediaItems);
        await renderRecentDirectories();
      }
    } catch (error) {
      console.error(error);
      setPermissionStatus("目录扫描失败");
    }
  }

  async function openFallbackFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    try {
      state.canWrite = false;
      state.activeServerDirectory = null;
      state.rootHandle = null;
      state.rootName = inferFallbackRootName(files);
      state.sourceKind = "files";
      state.mediaItems = [];
      state.filteredItems = [];
      state.lyricsHandles = new Map();
      state.activeItem = null;
      clearActiveUrl();
      stopPlayers();
      clearLyrics("暂无歌词");
      showEmptyPlayer();
      renderMediaList();

      const result = scanFallbackFiles(files);
      state.mediaItems = result.mediaItems.sort((a, b) => collator.compare(a.path, b.path));
      state.lyricsHandles = result.lyricsHandles;
      attachLyricsToMediaItems();

      applyFilters();
      updateLibrarySummary();
      setPermissionStatus("已载入文件，Safari 模式无法缓存目录或写入歌词");
    } catch (error) {
      console.error(error);
      setPermissionStatus("文件载入失败");
    }
  }

  async function refreshServerDirectories() {
    try {
      const response = await fetch("/api/server-directories", {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`server api ${response.status}`);
      const payload = await response.json();
      state.serverModeAvailable = true;
      state.serverCanManage = Boolean(payload.canManage);
      state.serverDirectories = Array.isArray(payload.directories)
        ? payload.directories
        : [];
      state.lanAddress = String(payload.lanAddress || "");
      state.lanUrl = String(payload.lanUrl || "");
      state.serverPort = String(payload.serverPort || "");
      updateLanAddress(payload);
      els.serverLibraryForm.classList.toggle("hidden", !state.serverCanManage);
      await renderRecentDirectories();
    } catch (error) {
      state.serverModeAvailable = false;
      state.serverCanManage = false;
      state.serverDirectories = [];
      state.lanAddress = "";
      state.lanUrl = "";
      state.serverPort = "";
      updateLanAddress();
      els.serverLibraryForm.classList.add("hidden");
    }
  }

  function updateLanAddress(payload = null) {
    if (!els.lanAddress) return;

    const address = String(
      payload?.lanAddress || state.lanAddress || getPrivateLocationHost(),
    ).trim();
    const port = String(
      payload?.serverPort || state.serverPort || window.location.port || "",
    ).trim();
    const url = String(payload?.lanUrl || state.lanUrl || buildLanUrl(address, port)).trim();
    const addresses = Array.isArray(payload?.lanAddresses)
      ? payload.lanAddresses.filter(Boolean)
      : [];

    if (!address) {
      els.lanAddress.textContent = "局域网 IP：启动 server.py 后显示";
      els.lanAddress.title = "需要通过 python3 server.py 启动播放器";
      els.lanAddress.classList.add("muted");
      return;
    }

    els.lanAddress.textContent = `局域网 IP：${address}${port ? `:${port}` : ""}`;
    els.lanAddress.title = addresses.length > 1
      ? `手机访问：${url}\n可用地址：${addresses.join(", ")}`
      : `手机访问：${url}`;
    els.lanAddress.classList.remove("muted");
  }

  function buildLanUrl(address, port) {
    if (!address) return "";
    const protocol = window.location.protocol.startsWith("http")
      ? window.location.protocol
      : "http:";
    return `${protocol}//${address}${port ? `:${port}` : ""}`;
  }

  function getPrivateLocationHost() {
    const host = window.location.hostname.replace(/^\[|\]$/g, "");
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return host;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return host;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return host;
    return "";
  }

  async function addServerDirectory() {
    const path = els.serverPathInput.value.trim();
    if (!path) {
      setPermissionStatus("请输入电脑上的媒体目录路径");
      els.serverPathInput.focus();
      return;
    }

    try {
      setPermissionStatus("正在加入服务器媒体库...");
      const pendingLocalRecord = state.pendingLocalShareRecordId && state.db
        ? await getDirectoryRecord(state.pendingLocalShareRecordId)
        : null;
      const body = { path, shared: true };
      if (pendingLocalRecord?.name) {
        body.name = pendingLocalRecord.name;
      }

      const response = await fetch("/api/server-directories", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const payload = await readApiPayload(response);
      if (!response.ok) throw new Error(payload.error || "目录加入失败");

      els.serverPathInput.value = "";
      els.serverPathInput.placeholder = "/Users/you/Music";
      if (pendingLocalRecord && payload.directory) {
        await linkLocalRecordToServer(pendingLocalRecord, payload.directory);
      }
      await refreshServerDirectories();
      const record = payload.directory || state.serverDirectories[0];
      if (record) {
        await openServerDirectory(record);
      } else {
        setPermissionStatus("服务器媒体库已更新");
      }
    } catch (error) {
      console.error(error);
      setPermissionStatus(error.message || "服务器目录加入失败");
    }
  }

  async function updateServerDirectorySharing(id, shared) {
    const record = state.serverDirectories.find((entry) => entry.id === id);
    if (!record) return;

    record.shared = shared;
    renderRecentDirectories();

    try {
      const response = await fetch(`/api/server-directories/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ shared }),
      });
      const payload = await readApiPayload(response);
      if (!response.ok) throw new Error(payload.error || "共享状态保存失败");
      await refreshServerDirectories();
      setPermissionStatus(shared ? "已允许手机访问该目录" : "已取消该目录共享");
    } catch (error) {
      console.error(error);
      record.shared = !shared;
      await renderRecentDirectories();
      setPermissionStatus(error.message || "共享状态保存失败");
    }
  }

  async function updateLocalDirectorySharing(id, shared) {
    if (!state.db) return;

    let record = await getDirectoryRecord(id);
    if (!record) return;

    if (record.sharePending) {
      record.sharePending = false;
      if (state.pendingLocalShareRecordId === record.id) {
        state.pendingLocalShareRecordId = "";
        els.serverPathInput.placeholder = "/Users/you/Music";
      }
      await putDirectoryRecord(record);
    }

    if (!state.serverModeAvailable || !state.serverCanManage) {
      record.shared = false;
      record.sharePending = false;
      await putDirectoryRecord(record);
      await renderRecentDirectories();
      setPermissionStatus("本机最近目录共享需要用 server.py 在电脑端启动");
      return;
    }

    const linkedDirectory = findLinkedServerDirectory(record);
    if (linkedDirectory) {
      record.serverDirectoryId = linkedDirectory.id;
      record.serverPath = linkedDirectory.path || record.serverPath || "";
      record.shared = shared;
      record.sharePending = false;
      await putDirectoryRecord(record);
      await updateServerDirectorySharing(linkedDirectory.id, shared);
      return;
    }

    if (!shared) {
      record.shared = false;
      record.sharePending = false;
      await putDirectoryRecord(record);
      await renderRecentDirectories();
      setPermissionStatus("已取消该目录共享");
      return;
    }

    const resolvedDirectory = await resolveServerDirectoryForLocal(record);
    if (resolvedDirectory) return;

    record = await getDirectoryRecord(id) || record;
    record.shared = false;
    record.sharePending = false;
    await putDirectoryRecord(record);
    await renderRecentDirectories();
  }

  async function pickServerDirectoryFromSystem(options = {}) {
    try {
      setPermissionStatus("请选择电脑媒体目录...");
      const response = await fetch("/api/pick-directory", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: options.name || "",
          shared: options.shared !== false,
        }),
      });
      const payload = await readApiPayload(response);

      if (response.status === 404 || response.status === 405 || response.status === 501) {
        return false;
      }
      if (!response.ok) {
        throw new Error(payload.error || "目录选择失败");
      }

      await refreshServerDirectories();
      const record = payload.directory || state.serverDirectories[0];
      if (record) {
        await openServerDirectory(record);
      } else {
        setPermissionStatus("服务器媒体库已更新");
      }
      return true;
    } catch (error) {
      console.warn(error);
      setPermissionStatus(error.message || "目录选择未完成");
      return true;
    }
  }

  async function resolveServerDirectoryForLocal(record) {
    try {
      setPermissionStatus("正在自动识别该最近目录...");
      const preparedRecord = await ensureLocalRecordShareSample(record);
      const response = await fetch("/api/server-directories/resolve", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: preparedRecord.name,
          mediaCount: preparedRecord.mediaCount || 0,
          samples: preparedRecord.mediaSample || [],
          shared: true,
        }),
      });
      const payload = await readApiPayload(response);

      if (!response.ok) {
        await prepareManualLocalDirectoryLink(
          preparedRecord,
          payload.error || "无法自动定位该目录；可在电脑目录中填入绝对路径",
        );
        return null;
      }

      if (!payload.directory) {
        await prepareManualLocalDirectoryLink(
          preparedRecord,
          "无法自动定位该目录；可在电脑目录中填入绝对路径",
        );
        return null;
      }

      await linkLocalRecordToServer(preparedRecord, payload.directory);
      await refreshServerDirectories();
      setPermissionStatus("已共享，手机端可访问");
      return payload.directory;
    } catch (error) {
      console.warn(error);
      await prepareManualLocalDirectoryLink(
        record,
        error.message || "无法自动定位该目录；可在电脑目录中填入绝对路径",
      );
      return null;
    }
  }

  async function prepareManualLocalDirectoryLink(record, message) {
    state.pendingLocalShareRecordId = record.id;
    record.shared = false;
    record.sharePending = false;
    await putDirectoryRecord(record);
    await renderRecentDirectories();

    els.serverPathInput.value = "";
    els.serverPathInput.placeholder = `可输入 ${record.name} 的电脑绝对路径`;
    setPermissionStatus(message);
  }

  function findLinkedServerDirectory(localRecord) {
    if (!localRecord) return null;

    if (localRecord.serverDirectoryId) {
      const direct = state.serverDirectories.find(
        (entry) => entry.id === localRecord.serverDirectoryId,
      );
      if (direct) return direct;
    }

    if (localRecord.serverPath) {
      const byPath = state.serverDirectories.find(
        (entry) => entry.path && entry.path === localRecord.serverPath,
      );
      if (byPath) return byPath;
    }

    const sameName = state.serverDirectories.filter(
      (entry) => entry.name === localRecord.name,
    );
    return sameName.length === 1 ? sameName[0] : null;
  }

  async function linkLocalRecordToServer(localRecord, serverDirectory) {
    if (!state.db || !localRecord || !serverDirectory) return;

    const nextRecord = {
      ...localRecord,
      serverDirectoryId: serverDirectory.id,
      serverPath: serverDirectory.path || localRecord.serverPath || "",
      shared: Boolean(serverDirectory.shared),
      sharePending: false,
    };
    await putDirectoryRecord(nextRecord);
    state.pendingLocalShareRecordId = "";
  }

  async function ensureLocalRecordShareSample(record) {
    if (Array.isArray(record.mediaSample) && record.mediaSample.length) {
      return record;
    }

    let mediaItems = null;
    if (
      state.rootHandle &&
      record.handle?.isSameEntry &&
      (await record.handle.isSameEntry(state.rootHandle))
    ) {
      mediaItems = state.mediaItems;
    }

    if (!mediaItems && record.handle) {
      const readAllowed = await ensurePermission(record.handle, "read");
      if (!readAllowed) {
        throw new Error("未获得目录读取权限，无法自动共享");
      }
      const result = await scanDirectory(record.handle);
      mediaItems = result.mediaItems;
    }

    if (!mediaItems) {
      throw new Error("该最近目录缺少可识别的目录信息");
    }

    const nextRecord = {
      ...record,
      mediaCount: mediaItems.length,
      mediaSample: buildLocalMediaSample(mediaItems),
    };
    await putDirectoryRecord(nextRecord);
    return nextRecord;
  }

  function buildLocalMediaSample(mediaItems) {
    return [...mediaItems]
      .filter((item) => item.path)
      .sort((a, b) => collator.compare(a.path, b.path))
      .slice(0, LOCAL_SHARE_SAMPLE_LIMIT)
      .map((item) => ({
        path: item.path,
        size: Number.isFinite(item.size) ? item.size : 0,
      }));
  }

  async function openServerDirectory(record) {
    try {
      setPermissionStatus("正在扫描服务器媒体库...");
      state.canWrite = Boolean(record.canWriteLyrics);
      state.activeServerDirectory = record;
      state.rootHandle = null;
      state.rootName = record.name;
      state.sourceKind = "server";
      state.mediaItems = [];
      state.filteredItems = [];
      state.lyricsHandles = new Map();
      state.activeItem = null;
      clearActiveUrl();
      stopPlayers();
      clearLyrics("暂无歌词");
      showEmptyPlayer();
      renderMediaList();

      const response = await fetch(
        `/api/server-directories/${encodeURIComponent(record.id)}/media`,
        { headers: { Accept: "application/json" } },
      );
      const payload = await readApiPayload(response);
      if (!response.ok) throw new Error(payload.error || "服务器目录扫描失败");

      const directory = payload.directory || record;
      state.activeServerDirectory = directory;
      state.canWrite = Boolean(directory.canWriteLyrics);
      state.rootName = directory.name;
      state.mediaItems = (payload.mediaItems || [])
        .map((item) => toServerMediaItem(directory, item))
        .sort((a, b) => collator.compare(a.path, b.path));

      applyFilters();
      updateLibrarySummary();
      await refreshServerDirectories();
      setPermissionStatus(
        directory.shared ? "服务器目录已载入，手机可访问" : "服务器目录已载入，仅本机可访问",
      );
    } catch (error) {
      console.error(error);
      setPermissionStatus(error.message || "服务器目录载入失败");
    }
  }

  function toServerMediaItem(directory, item) {
    const path = normalizePath(item.path);
    const encodedPath = encodeURIComponent(path);
    const baseName = item.baseName || stripExtension(item.name || getFileName(path));
    const folderPath = item.folderPath || getFolderPath(path);
    const id = `server:${directory.id}:${path}:${item.lastModified || 0}:${item.size || 0}`;

    return {
      baseName,
      duration: null,
      extension: item.extension || getExtension(item.name || path),
      fileHandle: null,
      folderPath,
      id,
      lastModified: item.lastModified || 0,
      lyricsHandle: null,
      lyricsUrl: `/api/server-directories/${encodeURIComponent(directory.id)}/lyrics?path=${encodedPath}`,
      mediaUrl: `/api/server-directories/${encodeURIComponent(directory.id)}/file?path=${encodedPath}`,
      name: item.name || getFileName(path),
      parentHandle: null,
      path,
      serverDirectoryId: directory.id,
      size: item.size || 0,
      source: "server",
      type: item.type,
    };
  }

  async function readApiPayload(response) {
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (error) {
      return { error: text };
    }
  }

  function scanFallbackFiles(files) {
    const mediaItems = [];
    const lyricsHandles = new Map();

    files.forEach((file) => {
      const rawPath = file.webkitRelativePath || file.name;
      const path = normalizePath(rawPath);
      const folderPath = getFolderPath(path);
      const fileName = getFileName(path);
      const extension = getExtension(fileName);
      if (!extension) return;

      const baseName = stripExtension(fileName);
      const lyricKey = getLyricKey(folderPath, baseName);
      if (LYRIC_EXTENSIONS.has(extension)) {
        const existing = lyricsHandles.get(lyricKey);
        if (!existing || extension === "lrc") {
          lyricsHandles.set(lyricKey, { extension, file });
        }
        return;
      }

      const isAudio = AUDIO_EXTENSIONS.has(extension);
      const isVideo = VIDEO_EXTENSIONS.has(extension);
      if (!isAudio && !isVideo) return;

      mediaItems.push({
        baseName,
        duration: null,
        extension,
        file,
        fileHandle: null,
        folderPath,
        id: `${path}:${file.lastModified}:${file.size}`,
        lastModified: file.lastModified,
        lyricsHandle: null,
        name: fileName,
        parentHandle: null,
        path,
        size: file.size,
        type: isAudio ? "audio" : "video",
      });
    });

    return { mediaItems, lyricsHandles };
  }

  async function requestBestPermission(handle) {
    const readWrite = await ensurePermission(handle, "readwrite");
    if (readWrite) return { read: true, write: true };

    const read = await ensurePermission(handle, "read");
    return { read, write: false };
  }

  async function ensurePermission(handle, mode) {
    if (!handle?.queryPermission || !handle?.requestPermission) {
      return true;
    }

    const descriptor = { mode };
    if ((await handle.queryPermission(descriptor)) === "granted") {
      return true;
    }
    return (await handle.requestPermission(descriptor)) === "granted";
  }

  async function scanDirectory(rootHandle) {
    const mediaItems = [];
    const lyricsHandles = new Map();

    async function walk(directoryHandle, folderPath) {
      for await (const entry of directoryHandle.values()) {
        if (entry.kind === "directory") {
          if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
          const nextPath = folderPath ? `${folderPath}/${entry.name}` : entry.name;
          await walk(entry, nextPath);
          continue;
        }

        const extension = getExtension(entry.name);
        if (!extension) continue;

        const baseName = stripExtension(entry.name);
        const lyricKey = getLyricKey(folderPath, baseName);
        if (LYRIC_EXTENSIONS.has(extension)) {
          const existing = lyricsHandles.get(lyricKey);
          if (!existing || extension === "lrc") {
            lyricsHandles.set(lyricKey, { extension, handle: entry });
          }
          continue;
        }

        const isAudio = AUDIO_EXTENSIONS.has(extension);
        const isVideo = VIDEO_EXTENSIONS.has(extension);
        if (!isAudio && !isVideo) continue;

        let fileMeta = { lastModified: 0, size: 0 };
        try {
          const file = await entry.getFile();
          fileMeta = {
            lastModified: file.lastModified,
            size: file.size,
          };
        } catch (error) {
          console.warn("读取文件信息失败", entry.name, error);
        }

        const path = folderPath ? `${folderPath}/${entry.name}` : entry.name;
        mediaItems.push({
          baseName,
          duration: null,
          extension,
          fileHandle: entry,
          folderPath,
          id: `${path}:${fileMeta.lastModified}:${fileMeta.size}`,
          lastModified: fileMeta.lastModified,
          lyricsHandle: null,
          name: entry.name,
          parentHandle: directoryHandle,
          path,
          size: fileMeta.size,
          type: isAudio ? "audio" : "video",
        });
      }
    }

    await walk(rootHandle, "");
    return { mediaItems, lyricsHandles };
  }

  function attachLyricsToMediaItems() {
    state.mediaItems.forEach((item) => {
      const record = state.lyricsHandles.get(getLyricKey(item.folderPath, item.baseName));
      item.lyricsHandle = record?.handle || null;
      item.lyricsFile = record?.file || null;
    });
  }

  function applyFilters() {
    const text = state.searchText;
    state.filteredItems = state.mediaItems.filter((item) => {
      const typeMatches =
        item.isAudiobook || state.selectedType === "all" || item.type === state.selectedType;
      if (!typeMatches) return false;
      if (!text) return true;
      return `${item.name} ${item.path}`.toLowerCase().includes(text);
    });

    renderMediaList();
    setPlaybackButtons();
  }

  function renderMediaList() {
    els.mediaList.innerHTML = "";
    els.visibleCount.textContent = `${state.filteredItems.length} 项`;

    if (!state.filteredItems.length) {
      const empty = document.createElement("div");
      empty.className = "empty-list";
      empty.textContent = state.mediaItems.length
        ? state.contentMode === "audiobook"
          ? "没有匹配的章节"
          : "没有匹配的媒体"
        : state.contentMode === "audiobook"
          ? "请从书架选择一本有声书"
          : "请选择媒体目录";
      els.mediaList.append(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    state.filteredItems.forEach((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "media-item";
      button.dataset.mediaId = item.id;
      button.classList.toggle("active", item.id === state.activeItem?.id);

      const icon = document.createElement("span");
      icon.className = `media-icon ${item.isAudiobook ? "audiobook" : item.type}`;
      icon.innerHTML = getMediaIcon(item.isAudiobook ? "audiobook" : item.type);

      const text = document.createElement("span");
      const name = document.createElement("span");
      name.className = "media-name";
      name.textContent = item.name;
      const path = document.createElement("span");
      path.className = "media-path";
      path.textContent = item.folderPath || state.rootName || "/";
      text.append(name, path);

      const duration = document.createElement("span");
      duration.className = "media-duration";
      duration.dataset.durationFor = item.id;
      const progress = item.isAudiobook
        ? state.audiobookProgress[
            `${item.audiobookBookId}:${item.audiobookChapterId}`
          ]
        : null;
      if (item.synthesisStatus === "queued") {
        duration.textContent = item.synthesisQueuePosition > 0
          ? `排队 ${item.synthesisQueuePosition}`
          : "排队中";
      } else if (item.synthesisStatus === "running") {
        duration.textContent = "合成中";
      } else if (item.synthesisStatus === "failed") {
        duration.textContent = "可重试";
      } else {
        duration.textContent = progress?.time > 3
          ? `续 ${formatClock(progress.time)}`
          : formatDuration(item.duration);
      }

      button.append(icon, text, duration);
      fragment.append(button);
    });

    els.mediaList.append(fragment);
  }

  async function playItem(item, options = {}) {
    try {
      if (item.isAudiobook) {
        const signature = getTtsSignature();
        const needsSynthesis =
          options.forceSynthesis || !item.mediaUrl || item.ttsSignature !== signature;
        if (needsSynthesis) {
          clearActiveUrl();
          stopPlayers();
          state.activeItem = item;
          item.resumeApplied = false;
          updateNowPlaying(item);
          renderMediaList();
          showPlayerFor("audio");
          setPlaybackButtons();
          await loadAudiobookChapterText(item);
          const ready = await synthesizeAudiobookItem(item, {
            autoplay: options.autoplay !== false,
            force: options.forceSynthesis,
            signature,
          });
          if (!ready || state.activeItem?.id !== item.id) return;
        }
      }

      const source = await getPlayableSource(item);
      clearActiveUrl();
      stopPlayers();

      const player = item.type === "video" ? els.videoPlayer : els.audioPlayer;
      const otherPlayer = item.type === "video" ? els.audioPlayer : els.videoPlayer;

      otherPlayer.removeAttribute("src");
      otherPlayer.load();
      player.src = source.url;

      state.activeItem = item;
      state.activeMedia = player;
      state.activeUrl = source.url;
      state.activeUrlIsObject = source.revoke;
      item.resumeApplied = false;
      updateNowPlaying(item);
      renderMediaList();
      showPlayerFor(item.type);
      setPlaybackButtons();

      if (options.restart) {
        player.currentTime = 0;
      }

      if (options.autoplay !== false) {
        await startActivePlayback();
      } else {
        player.load();
      }

      if (item.isAudiobook) {
        await loadAudiobookChapterText(item);
        renderAudiobookChapterText(item);
      } else if (item.type === "audio") {
        ensureLyricsFor(item);
      } else {
        clearLyrics("视频无歌词");
      }
      updatePlaybackControls();
    } catch (error) {
      console.error(error);
      setPermissionStatus(error.message || (item.isAudiobook ? "章节朗读失败" : "媒体加载失败"));
    }
  }

  async function synthesizeAudiobookItem(item, options = {}) {
    if (!item.isAudiobook) return false;
    const signature = options.signature || getTtsSignature();
    if (
      !options.force
      && item.pendingTtsSignature === signature
      && ["queued", "running"].includes(item.synthesisStatus)
    ) {
      item.synthesisAutoplay = item.synthesisAutoplay || options.autoplay;
      showAudiobookQueueStatus(item);
      return false;
    }

    const settings = getTtsSettings();
    if (!settings.engine || !settings.voice) {
      throw new Error("没有可用的中文 TTS 语音");
    }
    if (state.activeItem?.id === item.id) {
      setPermissionStatus(options.force ? "正在加入重新生成队列..." : "正在加入语音合成队列...");
    }
    const response = await fetch(
      `/api/audiobooks/${encodeURIComponent(item.audiobookBookId)}/chapters/${encodeURIComponent(item.audiobookChapterId)}/synthesize`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...settings, force: Boolean(options.force) }),
      },
    );
    const payload = await readApiPayload(response);
    if (!response.ok) throw new Error(payload.error || "章节语音生成失败");
    item.pendingTtsSignature = signature;
    item.synthesisAutoplay = Boolean(options.autoplay);
    applyAudiobookSynthesisStatus(item, payload);
    if (payload.status === "ready") {
      item.mediaUrl = payload.audioUrl;
      item.ttsSignature = signature;
      item.pendingTtsSignature = "";
      item.synthesisStatus = "ready";
      renderMediaList();
      if (state.activeItem?.id === item.id) {
        setPermissionStatus(payload.cached ? "章节语音已从缓存载入" : "章节语音已生成");
      }
      return true;
    }

    showAudiobookQueueStatus(item);
    monitorAudiobookSynthesis(item, payload.jobId, signature);
    return false;
  }

  function applyAudiobookSynthesisStatus(item, payload) {
    item.synthesisJobId = payload.jobId || item.synthesisJobId || "";
    item.synthesisStatus = payload.status || "queued";
    item.synthesisQueuePosition = Number(payload.queuePosition) || 0;
    item.synthesisError = payload.error || "";
    renderMediaList();
    updateAudiobookControls();
  }

  function showAudiobookQueueStatus(item) {
    if (state.activeItem?.id !== item.id) return;
    if (item.synthesisStatus === "running") {
      setPermissionStatus("正在后台合成当前章节；可以继续选择其他章节");
      return;
    }
    const position = Number(item.synthesisQueuePosition) || 0;
    setPermissionStatus(
      position > 0
        ? `已加入语音合成队列（前方 ${Math.max(position - 1, 0)} 章）；可以继续选择其他章节`
        : "已加入语音合成队列；可以继续选择其他章节",
    );
  }

  async function monitorAudiobookSynthesis(item, jobId, signature) {
    if (!jobId) return;
    const monitorVersion = (item.synthesisMonitorVersion || 0) + 1;
    item.synthesisMonitorVersion = monitorVersion;
    while (
      item.synthesisMonitorVersion === monitorVersion
      && item.synthesisJobId === jobId
    ) {
      await waitFor(1200);
      let response;
      let payload;
      try {
        const jobQuery = new URLSearchParams({ job: jobId });
        response = await fetch(
          `/api/audiobooks/${encodeURIComponent(item.audiobookBookId)}/chapters/${encodeURIComponent(item.audiobookChapterId)}/synthesize?${jobQuery}`,
          { headers: { Accept: "application/json" } },
        );
        payload = await readApiPayload(response);
      } catch (error) {
        console.warn("语音合成状态读取失败", error);
        continue;
      }
      if (item.synthesisMonitorVersion !== monitorVersion) return;
      if (!response.ok) {
        item.synthesisStatus = "failed";
        item.synthesisError = payload.error || "语音合成任务状态读取失败";
        item.pendingTtsSignature = "";
        renderMediaList();
        updateAudiobookControls();
        if (state.activeItem?.id === item.id) {
          setPermissionStatus(item.synthesisError);
        }
        return;
      }

      applyAudiobookSynthesisStatus(item, payload);
      if (payload.status === "ready") {
        item.mediaUrl = payload.audioUrl;
        item.ttsSignature = signature;
        item.pendingTtsSignature = "";
        item.synthesisJobId = "";
        renderMediaList();
        if (
          state.activeItem?.id === item.id
          && getTtsSignature() === signature
        ) {
          setPermissionStatus("章节语音已生成，正在载入...");
          await playItem(item, { autoplay: item.synthesisAutoplay !== false });
        }
        return;
      }
      if (payload.status === "failed") {
        item.pendingTtsSignature = "";
        item.synthesisJobId = "";
        if (state.activeItem?.id === item.id) {
          setPermissionStatus(payload.error || "章节语音生成失败");
        }
        return;
      }
      showAudiobookQueueStatus(item);
    }
  }

  function waitFor(milliseconds) {
    return new Promise((resolve) => {
      window.setTimeout(resolve, milliseconds);
    });
  }

  async function loadAudiobookChapterText(item) {
    if (!item.isAudiobook || item.chapterText) {
      if (item.chapterText) renderAudiobookChapterText(item);
      return;
    }
    const response = await fetch(
      `/api/audiobooks/${encodeURIComponent(item.audiobookBookId)}/chapters/${encodeURIComponent(item.audiobookChapterId)}`,
      { headers: { Accept: "application/json" } },
    );
    const payload = await readApiPayload(response);
    if (!response.ok) throw new Error(payload.error || "章节正文读取失败");
    item.chapterText = payload.chapter?.text || "";
    renderAudiobookChapterText(item);
  }

  function renderAudiobookChapterText(item) {
    if (!item?.isAudiobook || state.activeItem?.id !== item.id) return;
    els.lyricsView.innerHTML = "";
    const fragment = document.createDocumentFragment();
    (item.chapterText || "").split(/\n+/).forEach((text) => {
      const paragraphText = text.trim();
      if (!paragraphText) return;
      const paragraph = document.createElement("p");
      paragraph.className = "novel-paragraph";
      paragraph.textContent = paragraphText;
      fragment.append(paragraph);
    });
    if (!fragment.childNodes.length) {
      const empty = document.createElement("p");
      empty.className = "muted-line";
      empty.textContent = "正文为空";
      fragment.append(empty);
    }
    els.lyricsView.append(fragment);
    setLyricsStatus(`${item.characterCount || 0} 字`);
  }

  async function getPlayableSource(item) {
    if (item.source === "server" && item.mediaUrl) {
      return { revoke: false, url: item.mediaUrl };
    }

    const file = await getPlayableFile(item);
    return {
      revoke: true,
      url: URL.createObjectURL(file),
    };
  }

  async function getPlayableFile(item) {
    if (item.file) return item.file;

    try {
      return await item.fileHandle.getFile();
    } catch (error) {
      if (!state.rootHandle) throw error;

      const readAllowed = await ensurePermission(state.rootHandle, "read");
      if (!readAllowed) {
        throw new Error("未获得目录读取权限");
      }
      return item.fileHandle.getFile();
    }
  }

  async function startActivePlayback() {
    if (!state.activeMedia) return;
    try {
      await state.activeMedia.play();
      setPermissionStatus(state.activeItem?.isAudiobook
        ? `正在朗读 · ${els.ttsVoiceSelect.selectedOptions[0]?.textContent || "中文语音"}`
        : state.canWrite
          ? "正在播放，可下载歌词"
          : "正在播放，目录只读");
    } catch (error) {
      console.warn("播放被浏览器拦截", error);
      setPermissionStatus("已载入，点击播放按钮继续");
    }
  }

  async function togglePlayPause() {
    if (!state.activeMedia) {
      const pool = getPlaybackPool();
      if (pool.length) {
        await playItem(pool[0], { autoplay: true });
      }
      return;
    }

    if (state.activeMedia.paused || state.activeMedia.ended) {
      if (state.activeMedia.ended && Number.isFinite(state.activeMedia.duration)) {
        state.activeMedia.currentTime = 0;
      }
      await startActivePlayback();
    } else {
      state.activeMedia.pause();
      setPermissionStatus("已暂停");
    }

    updatePlaybackControls();
  }

  function commitSeek() {
    if (!state.activeMedia) return;
    const duration = state.activeMedia.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      state.isSeeking = false;
      updatePlaybackControls();
      return;
    }

    const requestedTime = clamp(Number(els.seekSlider.value), 0, duration);
    state.activeMedia.currentTime = requestedTime;
    state.isSeeking = false;
    updatePlaybackControls();
    updateSyncedLyrics();
  }

  function setVolume(value, options = {}) {
    const volume = clamp(Number(value), 0, 1);
    [els.audioPlayer, els.videoPlayer].forEach((player) => {
      player.volume = volume;
      player.muted = volume === 0;
    });

    if (options.persist) {
      savePlaybackPreference(VOLUME_STORAGE_KEY, String(volume));
      savePlaybackPreference(MUTED_STORAGE_KEY, String(volume === 0));
    }
    updateVolumeControls();
  }

  function toggleMute() {
    const referencePlayer = state.activeMedia || els.audioPlayer;
    const nextMuted = !referencePlayer.muted;
    const needsDefaultVolume = !nextMuted && referencePlayer.volume === 0;

    [els.audioPlayer, els.videoPlayer].forEach((player) => {
      player.muted = nextMuted;
      if (needsDefaultVolume) {
        player.volume = 0.5;
      }
    });

    savePlaybackPreference(MUTED_STORAGE_KEY, String(nextMuted));
    if (needsDefaultVolume) {
      savePlaybackPreference(VOLUME_STORAGE_KEY, "0.5");
    }
    updateVolumeControls();
  }

  function scheduleSleepTimer(minutes) {
    const normalizedMinutes = Math.round(Number(minutes));
    if (
      !Number.isFinite(normalizedMinutes)
      || normalizedMinutes < 1
      || normalizedMinutes > 1440
    ) {
      els.sleepTimerMinutes.setCustomValidity("请输入 1–1440 分钟");
      els.sleepTimerMinutes.reportValidity();
      els.sleepTimerMinutes.setCustomValidity("");
      els.sleepTimerMinutes.focus();
      return;
    }

    clearSleepTimerInterval();
    state.sleepTimerMode = "deadline";
    state.sleepTimerDeadline = Date.now() + normalizedMinutes * 60 * 1000;
    state.sleepTimerIntervalId = window.setInterval(checkSleepTimer, 1000);
    els.sleepTimerMinutes.value = "";
    els.sleepTimerDetails.open = false;
    updateSleepTimerUI();
    setPermissionStatus(`已设置 ${normalizedMinutes} 分钟后停止播放`);
  }

  function scheduleSleepAfterCurrent() {
    if (!state.activeItem || !state.activeMedia) {
      els.sleepTimerStatus.textContent = "请先播放一个文件";
      return;
    }

    clearSleepTimerInterval();
    state.sleepTimerMode = "after-current";
    state.sleepTimerDeadline = 0;
    els.sleepTimerDetails.open = false;
    updateSleepTimerUI();
    setPermissionStatus("已设置播放完本文件后停止");
  }

  function cancelSleepTimer(options = {}) {
    const wasActive = state.sleepTimerMode !== "off";
    clearSleepTimerInterval();
    state.sleepTimerMode = "off";
    state.sleepTimerDeadline = 0;
    els.sleepTimerDetails.open = false;
    updateSleepTimerUI();
    if (wasActive && !options.silent) {
      setPermissionStatus("已取消定时关闭");
    }
  }

  function clearSleepTimerInterval() {
    if (!state.sleepTimerIntervalId) return;
    window.clearInterval(state.sleepTimerIntervalId);
    state.sleepTimerIntervalId = 0;
  }

  function checkSleepTimer() {
    if (
      state.sleepTimerMode !== "deadline"
      || state.sleepTimerDeadline - Date.now() > 0
    ) {
      updateSleepTimerUI();
      return;
    }
    stopPlaybackForSleepTimer("定时关闭时间已到，已停止播放");
  }

  function stopPlaybackForSleepTimer(message) {
    if (state.activeMedia && !state.activeMedia.paused) {
      state.activeMedia.pause();
    }
    cancelSleepTimer({ silent: true });
    setPermissionStatus(message);
    updatePlaybackControls();
  }

  function updateSleepTimerUI() {
    const isActive = state.sleepTimerMode !== "off";
    let label = "";
    let status = "未设置";
    let title = "定时关闭";

    if (state.sleepTimerMode === "deadline") {
      const remainingSeconds = Math.max(
        0,
        Math.ceil((state.sleepTimerDeadline - Date.now()) / 1000),
      );
      label = formatClock(remainingSeconds);
      status = `${label} 后停止`;
      title = `定时关闭：剩余 ${label}`;
    } else if (state.sleepTimerMode === "after-current") {
      label = "本文件";
      status = "播完本文件后停止";
      title = "定时关闭：播完本文件后停止";
    }

    els.sleepTimerLabel.textContent = label;
    els.sleepTimerStatus.textContent = status;
    els.sleepTimerTrigger.classList.toggle("active", isActive);
    els.sleepTimerTrigger.title = title;
    els.sleepTimerTrigger.setAttribute("aria-label", title);
    els.sleepTimerCancelButton.disabled = !isActive;
    els.sleepTimerAfterCurrentButton.disabled = !state.activeItem || !state.activeMedia;
  }

  function restoreVolumePreference() {
    const storedVolume = readPlaybackPreference(VOLUME_STORAGE_KEY);
    const storedMuted = readPlaybackPreference(MUTED_STORAGE_KEY);
    const volume = Number.isFinite(Number(storedVolume))
      ? clamp(Number(storedVolume), 0, 1)
      : 0.85;
    const muted = storedMuted === "true" || volume === 0;

    [els.audioPlayer, els.videoPlayer].forEach((player) => {
      player.volume = volume;
      player.muted = muted;
    });
    updateVolumeControls();
  }

  function restoreLyricHints() {
    state.globalLyricHint = normalizeHintText(readPlaybackPreference(GLOBAL_LYRIC_HINT_KEY));
    els.globalLyricHint.value = state.globalLyricHint;

    try {
      state.trackLyricHints = JSON.parse(
        readPlaybackPreference(TRACK_LYRIC_HINTS_KEY) || "{}",
      );
    } catch (error) {
      state.trackLyricHints = {};
    }
    updateLyricHintInputs(null);
  }

  function updateLyricHintInputs(item) {
    if (!item) {
      els.trackLyricHint.value = "";
      els.trackLyricHint.disabled = true;
      return;
    }

    els.trackLyricHint.disabled = false;
    els.trackLyricHint.value = state.trackLyricHints[getTrackHintKey(item)] || "";
  }

  function saveTrackLyricHints() {
    savePlaybackPreference(TRACK_LYRIC_HINTS_KEY, JSON.stringify(state.trackLyricHints));
  }

  function updatePlaybackControls() {
    const player = state.activeMedia;
    const hasActiveMedia = Boolean(player && state.activeItem);
    const duration = hasActiveMedia && Number.isFinite(player.duration)
      ? player.duration
      : 0;
    const currentTime = hasActiveMedia && Number.isFinite(player.currentTime)
      ? player.currentTime
      : 0;
    const canSeek = hasActiveMedia && duration > 0;
    const isPlaying = hasActiveMedia && !player.paused && !player.ended;

    els.seekSlider.disabled = !canSeek;
    els.seekSlider.max = String(canSeek ? duration : 0);
    if (!state.isSeeking) {
      els.seekSlider.value = String(canSeek ? currentTime : 0);
    }
    const displayTime = state.isSeeking ? Number(els.seekSlider.value) : currentTime;
    els.currentTimeLabel.textContent = formatClock(canSeek ? displayTime : 0);
    els.durationTimeLabel.textContent = formatClock(canSeek ? duration : 0);

    els.playPauseButton.innerHTML = isPlaying ? getPauseIcon() : getPlayIcon();
    els.playPauseButton.title = isPlaying ? "暂停" : "播放";
    els.playPauseButton.setAttribute("aria-label", isPlaying ? "暂停" : "播放");
    updateVolumeControls();
    updateSleepTimerUI();
  }

  function updateVolumeControls() {
    const player = state.activeMedia || els.audioPlayer;
    const muted = player.muted || player.volume === 0;
    els.volumeSlider.value = muted ? "0" : String(player.volume);
    els.muteButton.innerHTML = getVolumeIcon(muted, player.volume);
    els.muteButton.title = muted ? "取消静音" : "静音";
    els.muteButton.setAttribute("aria-label", muted ? "取消静音" : "静音");
  }

  function playNext(options = {}) {
    const pool = getPlaybackPool();
    if (!pool.length) return;

    if (!state.activeItem) {
      playItem(pool[0]);
      return;
    }

    if (state.playbackMode === "repeat-one") {
      playItem(state.activeItem, { restart: true });
      return;
    }

    const currentIndex = pool.findIndex((item) => item.id === state.activeItem.id);
    let nextIndex = currentIndex + 1;

    if (state.playbackMode === "shuffle") {
      nextIndex = getRandomIndex(pool.length, currentIndex);
    } else if (nextIndex >= pool.length) {
      if (options.auto) {
        setPlaybackButtons();
        return;
      }
      nextIndex = 0;
    }

    playItem(pool[nextIndex] || pool[0]);
  }

  function playPrevious() {
    const pool = getPlaybackPool();
    if (!pool.length) return;

    if (!state.activeItem) {
      playItem(pool[0]);
      return;
    }

    const currentIndex = pool.findIndex((item) => item.id === state.activeItem.id);
    let previousIndex = currentIndex - 1;
    if (state.playbackMode === "shuffle") {
      previousIndex = getRandomIndex(pool.length, currentIndex);
    } else if (previousIndex < 0) {
      previousIndex = pool.length - 1;
    }
    playItem(pool[previousIndex] || pool[0]);
  }

  function handleMediaEnded() {
    if (!state.activeItem) return;
    saveAudiobookProgress({ force: true });
    if (state.sleepTimerMode === "after-current") {
      stopPlaybackForSleepTimer("本文件已播放完，已停止播放");
      return;
    }
    if (state.playbackMode === "repeat-one") {
      playItem(state.activeItem, { restart: true });
      return;
    }
    playNext({ auto: true });
  }

  function getPlaybackPool() {
    if (state.filteredItems.length) return state.filteredItems;
    return state.mediaItems;
  }

  function getRandomIndex(length, currentIndex) {
    if (length <= 1) return 0;
    let nextIndex = currentIndex;
    while (nextIndex === currentIndex) {
      nextIndex = Math.floor(Math.random() * length);
    }
    return nextIndex;
  }

  async function redownloadActiveLyrics() {
    if (state.lyricLoading) return;
    if (state.activeItem?.type !== "audio" || state.activeItem?.isAudiobook) return;
    await ensureLyricsFor(state.activeItem, { force: true });
  }

  async function ensureLyricsFor(item, options = {}) {
    if (item.type !== "audio" || item.isAudiobook) return;

    const force = Boolean(options.force);
    const requestId = state.lyricRequestId + 1;
    state.lyricRequestId = requestId;
    state.lyricLoading = true;
    updateLyricDownloadButton();
    clearLyrics(force ? "正在重新下载歌词..." : "正在读取歌词...");

    try {
      if (!force) {
        const loaded = await loadLocalLyrics(item, requestId);
        if (loaded) return;
      }

      if (!isActiveLyricRequest(item, requestId)) return;

      setLyricsStatus(force ? "正在按提示词查找..." : "正在联网查找...");
      const result = await fetchBestLyrics(item);
      if (!isActiveLyricRequest(item, requestId)) return;

      if (!result?.lyrics) {
        clearLyrics(force ? "未找到可替换歌词" : "未找到歌词");
        if (force) {
          setLyricsStatus("请调整提示词");
        }
        return;
      }

      const matchText = describeLyricsMatch(result.candidate);
      let sourceText = "在线歌词";
      if (canWriteLyrics(item)) {
        try {
          await writeLyricsFile(item, result.lyrics);
          sourceText = force ? "已重新下载并替换" : "已下载";
        } catch (error) {
          console.warn(error);
          sourceText = force ? "已重新下载，写入失败" : "在线歌词，写入失败";
        }
      } else {
        sourceText = force ? "已重新下载，目录只读未替换" : "在线歌词，目录只读";
      }

      renderLyrics(
        result.lyrics,
        matchText ? `${sourceText} · ${matchText}` : sourceText,
        matchText ? `匹配：${matchText}` : "",
      );
    } catch (error) {
      console.error(error);
      clearLyrics(force ? "重新下载失败" : "联网查找失败");
    } finally {
      if (state.lyricRequestId === requestId) {
        state.lyricLoading = false;
        updateLyricDownloadButton();
      }
    }
  }

  async function loadLocalLyrics(item, requestId) {
    if (item.source === "server") {
      try {
        const response = await fetch(item.lyricsUrl, {
          headers: { Accept: "text/plain" },
        });
        if (response.status === 204 || response.status === 404) return false;
        if (!response.ok) throw new Error(`歌词读取失败：${response.status}`);
        const text = (await response.text()).trim();
        if (!text || !isActiveLyricRequest(item, requestId)) return false;
        renderLyrics(text, "本地歌词");
        return true;
      } catch (error) {
        console.warn(error);
        return false;
      }
    }

    const lyricRecord =
      state.lyricsHandles.get(getLyricKey(item.folderPath, item.baseName)) ||
      (item.lyricsHandle ? { handle: item.lyricsHandle } : null) ||
      (item.lyricsFile ? { file: item.lyricsFile } : null);
    if (!lyricRecord?.handle && !lyricRecord?.file) {
      return false;
    }

    try {
      const file = lyricRecord.file || (await lyricRecord.handle.getFile());
      const text = (await file.text()).trim();
      if (!text || !isActiveLyricRequest(item, requestId)) return false;
      renderLyrics(text, "本地歌词");
      return true;
    } catch (error) {
      console.warn(error);
      return false;
    }
  }

  async function fetchBestLyrics(item) {
    const inferred = inferTrackInfo(item.baseName);
    if (!inferred.title) return null;

    const hints = getLyricSearchHints(item);
    const metadataHints = getLyricMetadataHints(item, inferred);
    const candidates = await searchLyrics(inferred, item.duration, hints, metadataHints);
    if (!candidates.length) return null;

    const ranked = candidates
      .map((candidate) => ({
        candidate,
        score: scoreCandidate(candidate, inferred, item.duration, hints, metadataHints),
      }))
      .sort((a, b) => b.score - a.score);

    const best = ranked.find(({ candidate }) =>
      isUsableLyricsCandidate(candidate, inferred, hints, metadataHints),
    );

    if (!best) return null;
    return {
      candidate: best.candidate,
      lyrics: normalizeLyricsText(getCandidateLyrics(best.candidate)),
    };
  }

  async function searchLyrics(inferred, duration, hints, metadataHints = []) {
    const allResults = [];
    const seen = new Set();
    const addResults = (results) => {
      results.forEach((result) => {
        const key = result.id || `${result.provider || ""}-${result.artistName}-${result.name}-${result.albumName}`;
        if (seen.has(key)) return;
        seen.add(key);
        allResults.push(result);
      });
    };

    if (canUseMainlandLyricsSearch()) {
      addResults(await fetchMainlandLyricsSearchResults(inferred, duration, hints));
      if (
        allResults.some((result) =>
          isUsableLyricsCandidate(result, inferred, hints, metadataHints),
        )
      ) {
        return allResults;
      }
    }

    const urls = buildLyricsSearchUrls(inferred, duration, hints);

    for (const batch of chunkArray(urls, LYRIC_SEARCH_BATCH_SIZE)) {
      const resultSets = await Promise.all(batch.map(fetchLyricsSearchResults));
      resultSets.forEach(addResults);
      if (
        allResults.some((result) =>
          isUsableLyricsCandidate(result, inferred, hints, metadataHints),
        )
      ) {
        break;
      }
    }

    return allResults;
  }

  function canUseMainlandLyricsSearch() {
    return state.serverModeAvailable && window.location.protocol.startsWith("http");
  }

  async function fetchMainlandLyricsSearchResults(inferred, duration, hints) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), LYRIC_SEARCH_TIMEOUT_MS);

    try {
      const response = await fetch(MAINLAND_LYRICS_SEARCH_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: inferred.title,
          artist: inferred.artist,
          duration: Number.isFinite(duration) ? Math.round(duration) : null,
          hints,
          queries: buildMainlandLyricsSearchQueries(inferred, hints),
        }),
        signal: controller.signal,
      });
      if (!response.ok) return [];
      const payload = await response.json();
      return Array.isArray(payload?.candidates) ? payload.candidates : [];
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.warn("大陆歌词源查询失败", error);
      }
      return [];
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async function fetchLyricsSearchResults(url) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), LYRIC_SEARCH_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) return [];
      const results = await response.json();
      return Array.isArray(results) ? results : [];
    } catch (error) {
      if (error?.name !== "AbortError") {
        console.warn("歌词查询失败", error);
      }
      return [];
    } finally {
      clearTimeout(timeoutId);
    }
  }

  function chunkArray(values, size) {
    const chunks = [];
    for (let index = 0; index < values.length; index += size) {
      chunks.push(values.slice(index, index + size));
    }
    return chunks;
  }

  function buildMainlandLyricsSearchQueries(inferred, hints = []) {
    const hintTexts = uniqueWords(hints);
    const titleBases = uniqueWords([
      inferred.title,
      ...hintTexts.filter((hint) => isLikelyTitleHint(hint, inferred)),
    ]);
    const artistBases = uniqueWords([
      inferred.artist,
      ...hintTexts.filter((hint) => !isLikelyTitleHint(hint, inferred)),
    ]);
    const titleVariants = uniqueRawTexts(
      titleBases.flatMap(getSimplifiedFirstTextSearchVariants),
    );
    const artistVariants = uniqueRawTexts(
      artistBases.flatMap(getSimplifiedFirstTextSearchVariants),
    );
    const queries = [];

    artistVariants.forEach((artist) => {
      titleVariants.forEach((title) => {
        queries.push(`${artist} ${title}`);
      });
    });
    titleVariants.forEach((title) => queries.push(title));

    return uniqueRawTexts(queries).slice(0, LYRIC_SEARCH_BATCH_SIZE * 6);
  }

  function buildLyricsSearchUrls(inferred, duration, hints = []) {
    const urls = [];
    const addUrl = (params) => {
      const url = new URL(LRCLIB_SEARCH_URL);
      Object.entries(params).forEach(([key, value]) => {
        if (value !== "" && value !== null && value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      });
      const href = url.toString();
      if (!urls.includes(href)) urls.push(href);
    };
    const hintTexts = uniqueWords(hints);
    const titleBases = uniqueWords([
      inferred.title,
      ...hintTexts.filter((hint) => isLikelyTitleHint(hint, inferred)),
    ]);
    const artistBases = uniqueWords([
      inferred.artist,
      ...hintTexts.filter((hint) => !isLikelyTitleHint(hint, inferred)),
    ]);
    const titleVariants = uniqueRawTexts(titleBases.flatMap(getTextSearchVariants));
    const artistVariants = uniqueRawTexts(artistBases.flatMap(getTextSearchVariants));
    const phrasePieces = uniqueWords([...hintTexts, inferred.artist, inferred.title]);

    getSearchPhraseVariants(phrasePieces).forEach((query) => addUrl({ q: query }));

    titleVariants.forEach((title) => {
      if (!artistVariants.length) {
        addUrl({ track_name: title });
        if (Number.isFinite(duration)) {
          addUrl({ track_name: title, duration: Math.round(duration) });
        }
        return;
      }

      artistVariants.forEach((artist) => {
        addUrl({ track_name: title, artist_name: artist });
        if (Number.isFinite(duration)) {
          addUrl({
            track_name: title,
            artist_name: artist,
            duration: Math.round(duration),
          });
        }
      });
    });

    titleVariants.forEach((title) => addUrl({ q: title }));

    return urls;
  }

  function isLikelyTitleHint(hint, inferred) {
    const title = compactSearchText(inferred.title);
    const text = compactSearchText(hint);
    if (!title || !text) return false;
    return getTitleTextMatchLevel(text, title) > 0;
  }

  function getSearchPhraseVariants(pieces) {
    const rawPieces = uniqueRawTexts(pieces);
    if (!rawPieces.length) return [];

    return uniqueRawTexts([
      rawPieces.map((piece) => convertCjkText(piece, SIMPLIFIED_TO_TRADITIONAL)).join(" "),
      rawPieces.join(" "),
      rawPieces.map((piece) => convertCjkText(piece, TRADITIONAL_TO_SIMPLIFIED)).join(" "),
    ]);
  }

  function getTextSearchVariants(value) {
    const text = normalizeHintText(value);
    if (!text) return [];

    return uniqueRawTexts([
      convertCjkText(text, SIMPLIFIED_TO_TRADITIONAL),
      text,
      convertCjkText(text, TRADITIONAL_TO_SIMPLIFIED),
    ]);
  }

  function getSimplifiedFirstTextSearchVariants(value) {
    const text = normalizeHintText(value);
    if (!text) return [];

    return uniqueRawTexts([
      convertCjkText(text, TRADITIONAL_TO_SIMPLIFIED),
      text,
      convertCjkText(text, SIMPLIFIED_TO_TRADITIONAL),
    ]);
  }

  function uniqueRawTexts(values) {
    const result = [];
    const seen = new Set();
    values.forEach((value) => {
      const text = normalizeHintText(value);
      const key = text.toLowerCase();
      if (!text || seen.has(key)) return;
      seen.add(key);
      result.push(text);
    });
    return result;
  }

  async function writeLyricsFile(item, lyrics) {
    if (item.source === "server") {
      const response = await fetch(item.lyricsUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ lyrics }),
      });
      if (!response.ok) {
        throw new Error(`歌词写入失败：${response.status}`);
      }
      return;
    }

    if (!state.rootHandle || !item.parentHandle) {
      throw new Error("目录句柄不可写");
    }

    const writeAllowed = await ensurePermission(state.rootHandle, "readwrite");
    if (!writeAllowed) {
      state.canWrite = false;
      throw new Error("没有写入权限");
    }

    const handle = await item.parentHandle.getFileHandle(`${item.baseName}.lrc`, {
      create: true,
    });
    const writable = await handle.createWritable();
    await writable.write(lyrics.endsWith("\n") ? lyrics : `${lyrics}\n`);
    await writable.close();

    item.lyricsHandle = handle;
    state.lyricsHandles.set(getLyricKey(item.folderPath, item.baseName), {
      extension: "lrc",
      handle,
    });
  }

  function canWriteLyrics(item) {
    if (!item) return false;
    if (item.source === "server") return Boolean(item.lyricsUrl && state.canWrite);
    return Boolean(state.canWrite && item.parentHandle);
  }

  function inferTrackInfo(baseName) {
    let clean = cleanTrackName(baseName);

    const separatorMatch = clean.match(/^(.+?)\s*[-–—－]\s*(.+)$/);
    if (separatorMatch) {
      return {
        artist: cleanTrackName(separatorMatch[1]),
        title: cleanTrackName(separatorMatch[2]),
      };
    }

    const underscoreParts = clean.split(/\s+_\s+/);
    if (underscoreParts.length >= 2) {
      return {
        artist: cleanTrackName(underscoreParts[0]),
        title: cleanTrackName(underscoreParts.slice(1).join(" ")),
      };
    }

    return {
      artist: "",
      title: clean,
    };
  }

  function scoreCandidate(candidate, inferred, duration, hints = [], metadataHints = []) {
    const candidateTitle = candidate.trackName || candidate.name || "";
    const candidateArtist = candidate.artistName || "";
    const candidateAlbum = candidate.albumName || "";
    const wantedArtist = normalizeSearchText(inferred.artist);
    const foundTitle = normalizeSearchText(candidateTitle);
    const foundArtist = normalizeSearchText(candidateArtist);
    const foundAlbum = normalizeSearchText(candidateAlbum);
    const titleMatchLevel = getTitleMatchLevel(candidateTitle, inferred, hints, foundArtist, metadataHints);
    const metadataMatchLevel = getMetadataMatchLevel(candidate, inferred, metadataHints);
    const requiresMetadataMatch = hasRequiredMetadataHints(inferred, metadataHints);
    let score = 0;

    if (titleMatchLevel >= 3) score += 8;
    else if (titleMatchLevel >= 2) score += 5;
    else if (titleMatchLevel >= 1) score += 3;
    else score -= 8;

    if (metadataMatchLevel >= 3) score += 8;
    else if (metadataMatchLevel >= 2) score += 6;
    else if (metadataMatchLevel >= 1) score += 3;
    else if (requiresMetadataMatch) score -= 30;

    if (wantedArtist) {
      if (foundArtist === wantedArtist) score += 5;
      else if (foundArtist && (foundArtist.includes(wantedArtist) || wantedArtist.includes(foundArtist))) score += 2;
    }

    hints.forEach((hint) => {
      const normalizedHint = normalizeSearchText(hint);
      if (!normalizedHint) return;
      if (foundArtist.includes(normalizedHint)) score += 4;
      if (foundTitle.includes(normalizedHint)) score += 2;
      if (foundAlbum.includes(normalizedHint)) score += 2;
    });

    const candidateDuration = Number(candidate.duration);
    if (Number.isFinite(duration) && Number.isFinite(candidateDuration)) {
      const difference = Math.abs(candidateDuration - duration);
      if (difference <= 2) score += 3;
      else if (difference <= 5) score += 1;
    }

    if (candidate.syncedLyrics) score += 2;
    if (candidate.plainLyrics) score += 1;
    if (isSimplifiedLyricsCandidate(candidate)) score += 3;
    score += Math.max(0, Number(candidate.sourcePriority) || 0);
    if (candidate.instrumental) score -= 5;

    return score;
  }

  function isSimplifiedLyricsCandidate(candidate) {
    return candidate?.script === "zh-Hans" || candidate?.simplified === true;
  }

  function getMetadataMatchLevel(candidate, inferred, metadataHints = []) {
    const requiredKeys = getRequiredMetadataKeys(inferred, metadataHints);
    if (!requiredKeys.length) return 0;

    const foundKeys = uniqueSearchKeys([
      candidate.artistName || "",
      candidate.albumName || "",
    ]);
    let bestLevel = 0;
    foundKeys.forEach((foundKey) => {
      requiredKeys.forEach((requiredKey) => {
        if (!foundKey || !requiredKey) return;
        if (foundKey === requiredKey) {
          bestLevel = Math.max(bestLevel, 3);
        } else if (isContainedMetadataMatch(foundKey, requiredKey)) {
          bestLevel = Math.max(bestLevel, 2);
        } else if (isCloseMetadataMatch(foundKey, requiredKey)) {
          bestLevel = Math.max(bestLevel, 1);
        }
      });
    });
    return bestLevel;
  }

  function hasRequiredMetadataHints(inferred, metadataHints = []) {
    return getRequiredMetadataKeys(inferred, metadataHints).length > 0;
  }

  function getRequiredMetadataKeys(inferred, metadataHints = []) {
    return uniqueSearchKeys([
      inferred.artist,
      ...metadataHints,
    ]).filter((key) => compactSearchText(key).length >= 2);
  }

  function isUsableLyricsCandidate(candidate, inferred, hints = [], metadataHints = []) {
    return (
      getCandidateLyrics(candidate) &&
      !candidate.instrumental &&
      isReliableLyricsMatch(candidate, inferred, hints, metadataHints)
    );
  }

  function isReliableLyricsMatch(candidate, inferred, hints = [], metadataHints = []) {
    const candidateTitle = candidate.trackName || candidate.name || "";
    const candidateArtist = candidate.artistName || "";
    const foundArtist = normalizeSearchText(candidateArtist);
    const titleMatchLevel = getTitleMatchLevel(candidateTitle, inferred, hints, foundArtist, metadataHints);
    const metadataMatchLevel = getMetadataMatchLevel(candidate, inferred, metadataHints);
    if (hasRequiredMetadataHints(inferred, metadataHints) && metadataMatchLevel <= 0) {
      return false;
    }
    if (titleMatchLevel >= 2) return true;
    if (titleMatchLevel >= 1) return metadataMatchLevel > 0 || !hasRequiredMetadataHints(inferred, metadataHints);
    return false;
  }

  function getTitleMatchLevel(candidateTitle, inferred, hints = [], foundArtist = "", metadataHints = []) {
    const foundTitles = getCandidateTitleKeys(candidateTitle);
    const wantedTitles = getWantedTitleKeys(inferred, hints, foundArtist, metadataHints);
    if (!foundTitles.length || !wantedTitles.length) return 0;

    let bestLevel = 0;
    foundTitles.forEach((foundTitle) => {
      wantedTitles.forEach((wantedTitle) => {
        if (!foundTitle || !wantedTitle) return;
        bestLevel = Math.max(bestLevel, getTitleTextMatchLevel(foundTitle, wantedTitle));
      });
    });
    return bestLevel;
  }

  function getCandidateTitleKeys(candidateTitle) {
    const titleWithoutBrackets = stripBracketedText(candidateTitle);
    return uniqueSearchKeys([
      candidateTitle,
      cleanTrackName(candidateTitle),
      titleWithoutBrackets,
      cleanTrackName(titleWithoutBrackets),
    ]);
  }

  function stripBracketedText(value) {
    return String(value || "")
      .replace(/\[[^\]]*]/g, " ")
      .replace(/【[^】]*】/g, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/（[^）]*）/g, " ")
      .replace(/「[^」]*」/g, " ")
      .replace(/『[^』]*』/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getWantedTitleKeys(inferred, hints = [], foundArtist = "", metadataHints = []) {
    const wantedArtist = normalizeSearchText(inferred.artist);
    const metadataKeys = new Set(getRequiredMetadataKeys(inferred, metadataHints));
    const titles = [normalizeSearchText(inferred.title)];

    hints.forEach((hint) => {
      const key = normalizeSearchText(hint);
      if (!key || key === wantedArtist || metadataKeys.has(key) || foundArtist.includes(key)) return;
      if (!isLikelyTitleHint(hint, inferred)) return;
      titles.push(key);
    });

    return uniqueSearchKeys(titles);
  }

  function uniqueSearchKeys(values) {
    const result = [];
    const seen = new Set();
    values.forEach((value) => {
      const key = normalizeSearchText(value);
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push(key);
    });
    return result;
  }

  function convertCjkText(value, map) {
    return Array.from(String(value || ""), (character) => map.get(character) || character).join("");
  }

  function getTitleTextMatchLevel(foundTitle, wantedTitle) {
    if (!foundTitle || !wantedTitle) return 0;
    if (foundTitle === wantedTitle) return 3;
    if (isContainedTitleMatch(foundTitle, wantedTitle)) return 2;
    if (isCloseTitleMatch(foundTitle, wantedTitle)) return 1;
    return 0;
  }

  function isContainedTitleMatch(foundTitle, wantedTitle) {
    const found = compactSearchText(foundTitle);
    const wanted = compactSearchText(wantedTitle);
    const shorter = Math.min(found.length, wanted.length);
    const longer = Math.max(found.length, wanted.length);
    if (shorter < 2 || shorter / longer < 0.75) return false;
    return found.includes(wanted) || wanted.includes(found);
  }

  function isContainedMetadataMatch(foundValue, wantedValue) {
    const found = compactSearchText(foundValue);
    const wanted = compactSearchText(wantedValue);
    if (Math.min(found.length, wanted.length) < 2) return false;
    return found.includes(wanted) || wanted.includes(found);
  }

  function isCloseMetadataMatch(foundValue, wantedValue) {
    const found = compactSearchText(foundValue);
    const wanted = compactSearchText(wantedValue);
    const longest = Math.max(found.length, wanted.length);
    if (longest < 4) return false;
    return levenshteinDistance(found, wanted) / longest <= 0.18;
  }

  function isCloseTitleMatch(foundTitle, wantedTitle) {
    const found = compactSearchText(foundTitle);
    const wanted = compactSearchText(wantedTitle);
    const longest = Math.max(found.length, wanted.length);
    if (longest < 4) return false;

    const distance = levenshteinDistance(found, wanted);
    if (longest <= 5) return distance <= 1;
    return distance / longest <= 0.2;
  }

  function compactSearchText(value) {
    return normalizeSearchText(value).replace(/\s+/g, "");
  }

  function levenshteinDistance(a, b) {
    if (a === b) return 0;
    if (!a) return b.length;
    if (!b) return a.length;

    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 0; i < a.length; i += 1) {
      const current = [i + 1];
      for (let j = 0; j < b.length; j += 1) {
        const cost = a[i] === b[j] ? 0 : 1;
        current[j + 1] = Math.min(
          current[j] + 1,
          previous[j + 1] + 1,
          previous[j] + cost,
        );
      }
      previous = current;
    }
    return previous[b.length];
  }

  function describeLyricsMatch(candidate) {
    if (!candidate) return "";
    const source = normalizeHintText(candidate.sourceName || "");
    const artist = normalizeHintText(candidate.artistName || "");
    const title = normalizeHintText(candidate.trackName || candidate.name || "");
    const track = artist && title ? `${artist} - ${title}` : artist || title;
    if (source && track) return `${source} · ${track}`;
    return source || track;
  }

  function getLyricSearchHints(item) {
    return uniqueWords([
      state.globalLyricHint,
      state.trackLyricHints[getTrackHintKey(item)],
    ]);
  }

  function getLyricMetadataHints(item, inferred) {
    const trackHint = state.trackLyricHints[getTrackHintKey(item)];
    return uniqueWords([
      inferred.artist,
      state.globalLyricHint,
      trackHint && !isLikelyTitleHint(trackHint, inferred) ? trackHint : "",
    ]);
  }

  function cleanTrackName(value) {
    const withoutDecorations = String(value || "")
      .normalize("NFKC")
      .replace(/^\s*\d{1,4}\s*[-_.、．－—–]\s*/, "")
      .replace(/\[[^\]]*(?:official|lyrics?|audio|video|mv|hd|hq|live|cover|remaster|完整版|歌词|现场|演唱会|谈话|沒識別|没识别|不知道)[^\]]*]/gi, " ")
      .replace(/【[^】]*(?:official|lyrics?|audio|video|mv|hd|hq|live|cover|remaster|完整版|歌词|现场|演唱会|谈话|沒識別|没识别|不知道)[^】]*】/gi, " ")
      .replace(/\([^)]*(?:official|lyrics?|audio|video|mv|hd|hq|live|cover|remaster|完整版|歌词|现场|演唱会|谈话|哥哥谈话|沒識別|没识别|不知道|国语|国語|粤语|粵語|中文|日语|日語|英语|英語|medley)[^)]*\)/gi, " ")
      .replace(/（[^）]*(?:official|lyrics?|audio|video|mv|hd|hq|live|cover|remaster|完整版|歌词|现场|演唱会|谈话|哥哥谈话|沒識別|没识别|不知道|国语|国語|粤语|粵語|中文|日语|日語|英语|英語|medley)[^）]*）/gi, " ")
      .replace(/(?:没识别出来|沒識別出來|不知道没识别出来|未识别|unknown track)/gi, " ")
      .replace(/[<>《》“”"]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    return withoutDecorations
      .replace(/^[\s._\-–—－()（）[\]【】]+|[\s._\-–—－()（）[\]【】]+$/g, "")
      .trim();
  }

  function normalizeHintText(value) {
    return String(value || "")
      .normalize("NFKC")
      .replace(/\s+/g, " ")
      .trim();
  }

  function uniqueWords(values) {
    const result = [];
    const seen = new Set();
    values.forEach((value) => {
      const text = normalizeHintText(value);
      const key = normalizeSearchText(text);
      if (!text || !key || seen.has(key)) return;
      seen.add(key);
      result.push(text);
    });
    return result;
  }

  function normalizeSearchText(text) {
    return convertCjkText(String(text || ""), TRADITIONAL_TO_SIMPLIFIED)
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  function getCandidateLyrics(candidate) {
    return candidate?.syncedLyrics || candidate?.plainLyrics || "";
  }

  function normalizeLyricsText(text) {
    return String(text || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .trim();
  }

  function renderLyrics(text, status, statusTitle = "") {
    const parsed = parseLyrics(text);
    state.lyricLines = parsed.lines;
    state.lyricType = parsed.type;
    state.syncedLyricIndex = -1;
    els.lyricsView.innerHTML = "";
    setLyricsStatus(status, statusTitle);

    if (!parsed.lines.length) {
      const empty = document.createElement("p");
      empty.className = "muted-line";
      empty.textContent = "暂无歌词";
      els.lyricsView.append(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    parsed.lines.forEach((line, index) => {
      const p = document.createElement("p");
      p.className = "lyric-line";
      p.dataset.lyricIndex = String(index);
      p.textContent = line.text || " ";
      fragment.append(p);
    });
    els.lyricsView.append(fragment);
    updateSyncedLyrics();
  }

  function parseLyrics(text) {
    const rows = String(text || "").split(/\n/);
    const synced = [];
    const plain = [];
    const timePattern = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?]/g;

    rows.forEach((row) => {
      timePattern.lastIndex = 0;
      const matches = [...row.matchAll(timePattern)];
      const cleanText = row.replace(timePattern, "").trim();
      if (!matches.length) {
        if (/^\[(?:ar|ti|al|by|offset|length|re|ve):/i.test(cleanText)) return;
        if (cleanText) plain.push({ text: cleanText });
        return;
      }

      matches.forEach((match) => {
        synced.push({
          text: cleanText,
          time: Number(match[1]) * 60 + Number(match[2]) + parseFraction(match[3]),
        });
      });
    });

    if (synced.length) {
      synced.sort((a, b) => a.time - b.time);
      return { lines: synced, type: "synced" };
    }
    return { lines: plain, type: "plain" };
  }

  function parseFraction(value) {
    if (!value) return 0;
    return Number(`0.${value.padEnd(3, "0").slice(0, 3)}`);
  }

  function updateSyncedLyrics() {
    if (state.lyricType !== "synced" || !state.activeMedia || !state.lyricLines.length) {
      return;
    }

    const currentTime = state.activeMedia.currentTime || 0;
    let nextIndex = -1;
    let low = 0;
    let high = state.lyricLines.length - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (state.lyricLines[mid].time <= currentTime) {
        nextIndex = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (nextIndex === state.syncedLyricIndex) return;

    const oldLine = els.lyricsView.querySelector(
      `[data-lyric-index="${state.syncedLyricIndex}"]`,
    );
    oldLine?.classList.remove("current");
    if (nextIndex < 0) {
      state.syncedLyricIndex = nextIndex;
      return;
    }

    const newLine = els.lyricsView.querySelector(`[data-lyric-index="${nextIndex}"]`);
    newLine?.classList.add("current");
    newLine?.scrollIntoView({ block: "center", behavior: "smooth" });
    state.syncedLyricIndex = nextIndex;
  }

  function clearLyrics(status) {
    state.lyricLines = [];
    state.lyricType = "none";
    state.syncedLyricIndex = -1;
    els.lyricsView.innerHTML = "";
    const line = document.createElement("p");
    line.className = "muted-line";
    line.textContent = status || "暂无歌词";
    els.lyricsView.append(line);
    setLyricsStatus("");
  }

  function isActiveLyricRequest(item, requestId) {
    return state.lyricRequestId === requestId && state.activeItem?.id === item.id;
  }

  function setLyricsStatus(text, title = "") {
    els.lyricsStatus.textContent = text || "";
    els.lyricsStatus.title = title || text || "";
  }

  function updateNowPlaying(item) {
    els.trackTitle.textContent = item.baseName;
    els.trackPath.textContent = item.path;
    updateLyricHintInputs(item);
  }

  function showPlayerFor(type) {
    els.emptyPlayer.classList.remove("active");
    els.audioStage.classList.toggle("active", type === "audio");
    els.videoPlayer.classList.toggle("active", type === "video");
  }

  function showEmptyPlayer() {
    els.emptyPlayer.classList.add("active");
    els.audioStage.classList.remove("active");
    els.videoPlayer.classList.remove("active");
    els.trackTitle.textContent = "未播放";
    els.trackPath.textContent = "";
    const label = els.emptyPlayer.querySelector("span");
    if (label) {
      label.textContent = state.contentMode === "audiobook"
        ? "请选择一个章节"
        : "请选择一个媒体文件";
    }
    updateLyricHintInputs(null);
  }

  function stopPlayers() {
    state.activeMedia = null;
    [els.audioPlayer, els.videoPlayer].forEach((player) => {
      player.pause();
      player.removeAttribute("src");
      player.load();
    });
    updatePlaybackControls();
  }

  function clearActiveUrl() {
    if (state.activeUrl && state.activeUrlIsObject) {
      URL.revokeObjectURL(state.activeUrl);
    }
    state.activeUrl = "";
    state.activeUrlIsObject = false;
  }

  function setPlaybackButtons() {
    const hasItems = getPlaybackPool().length > 0;
    const hasPlayableTarget = hasItems || Boolean(state.activeMedia);
    els.previousButton.disabled = !hasItems;
    els.playPauseButton.disabled = !hasPlayableTarget;
    els.nextButton.disabled = !hasItems;
    updateLyricDownloadButton();
    updateAudiobookControls();
    updatePlaybackControls();
  }

  function updateLyricDownloadButton() {
    const isAudio = state.activeItem?.type === "audio" && !state.activeItem?.isAudiobook;
    const disabled = !isAudio || state.lyricLoading;
    const label = state.lyricLoading ? "下载中" : "重新下载";
    const labelNode = els.reloadLyricsButton.querySelector("span");

    els.reloadLyricsButton.disabled = disabled;
    if (labelNode) labelNode.textContent = label;
    els.reloadLyricsButton.title = isAudio
      ? "按当前提示词重新下载并替换歌词"
      : "播放音乐后可重新下载歌词";
    els.reloadLyricsButton.setAttribute(
      "aria-label",
      isAudio ? "按当前提示词重新下载并替换歌词" : "播放音乐后可重新下载歌词",
    );
  }

  function updateAudiobookControls() {
    const isChapter = Boolean(state.activeItem?.isAudiobook);
    const synthesisStatus = state.activeItem?.synthesisStatus;
    const isSynthesizing = ["queued", "running"].includes(synthesisStatus);
    els.regenerateChapterButton.disabled = !isChapter || isSynthesizing;
    els.ttsEngineSelect.disabled = false;
    els.ttsVoiceSelect.disabled = false;
    els.ttsRateSelect.disabled = false;
    els.regenerateChapterButton.textContent = synthesisStatus === "queued"
      ? "队列中..."
      : synthesisStatus === "running"
        ? "合成中..."
        : "重新生成";
  }

  function updateDurationInList(item) {
    const node = els.mediaList.querySelector(`[data-duration-for="${CSS.escape(item.id)}"]`);
    if (node) node.textContent = formatDuration(item.duration);
  }

  function updateLibrarySummary() {
    if (state.contentMode === "audiobook") {
      if (!state.mediaItems.length) {
        els.librarySummary.textContent = state.audiobookBooks.length
          ? "请从书架选择一本书"
          : "尚未导入有声书";
        return;
      }
      const totalCharacters = state.mediaItems.reduce(
        (sum, item) => sum + (Number(item.characterCount) || 0),
        0,
      );
      els.librarySummary.textContent =
        `${state.rootName} · ${state.mediaItems.length} 章 · ${Math.round(totalCharacters / 1000)} 千字`;
      return;
    }
    const audioCount = state.mediaItems.filter((item) => item.type === "audio").length;
    const videoCount = state.mediaItems.filter((item) => item.type === "video").length;
    if (!state.mediaItems.length) {
      els.librarySummary.textContent = "未发现媒体";
      return;
    }
    els.librarySummary.textContent = `${state.rootName} · ${audioCount} 首音乐 · ${videoCount} 个视频`;
  }

  function setPermissionStatus(text) {
    els.permissionStatus.textContent = text;
  }

  function getMediaIcon(type) {
    if (type === "audiobook") {
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22z"></path>
          <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22z"></path>
        </svg>`;
    }
    if (type === "video") {
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4z"></path>
          <path d="m18 10 4-2v8l-4-2"></path>
        </svg>`;
    }

    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 18V5l12-2v13"></path>
        <circle cx="6" cy="18" r="3"></circle>
        <circle cx="18" cy="16" r="3"></circle>
      </svg>`;
  }

  function getPlayIcon() {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m8 5 11 7-11 7z"></path>
      </svg>`;
  }

  function getPauseIcon() {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8 5v14"></path>
        <path d="M16 5v14"></path>
      </svg>`;
  }

  function getVolumeIcon(muted, volume) {
    if (muted || volume === 0) {
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M11 5 6 9H3v6h3l5 4z"></path>
          <path d="m16 9 5 5"></path>
          <path d="m21 9-5 5"></path>
        </svg>`;
    }

    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4z"></path>
        <path d="M15.5 8.5a5 5 0 0 1 0 7"></path>
        <path d="M18.5 5.5a9 9 0 0 1 0 13"></path>
      </svg>`;
  }

  function getExtension(fileName) {
    const dot = fileName.lastIndexOf(".");
    if (dot <= 0 || dot === fileName.length - 1) return "";
    return fileName.slice(dot + 1).toLowerCase();
  }

  function stripExtension(fileName) {
    const dot = fileName.lastIndexOf(".");
    return dot > 0 ? fileName.slice(0, dot) : fileName;
  }

  function getLyricKey(folderPath, baseName) {
    return `${folderPath || ""}/${baseName}`.toLowerCase();
  }

  function getTrackHintKey(item) {
    return `${state.rootName || "files"}:${item.path || item.name}`.toLowerCase();
  }

  function normalizePath(path) {
    return String(path || "").replace(/\\/g, "/").replace(/^\/+/, "");
  }

  function getFolderPath(path) {
    const normalized = normalizePath(path);
    const slash = normalized.lastIndexOf("/");
    return slash >= 0 ? normalized.slice(0, slash) : "";
  }

  function getFileName(path) {
    const normalized = normalizePath(path);
    const slash = normalized.lastIndexOf("/");
    return slash >= 0 ? normalized.slice(slash + 1) : normalized;
  }

  function inferFallbackRootName(files) {
    const firstPath = normalizePath(files[0]?.webkitRelativePath || "");
    if (firstPath.includes("/")) return firstPath.split("/")[0];
    return `${files.length} 个文件`;
  }

  function formatDuration(value) {
    if (!Number.isFinite(value) || value <= 0) return "";
    const total = Math.round(value);
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function formatClock(value) {
    if (!Number.isFinite(value) || value <= 0) return "0:00";
    const total = Math.floor(value);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (hours) {
      return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }

  function readPlaybackPreference(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function savePlaybackPreference(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      console.warn("播放设置保存失败", error);
    }
  }

  function createRecordId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function getStore(mode = "readonly") {
    return state.db.transaction(STORE_NAME, mode).objectStore(STORE_NAME);
  }

  function getAllDirectoryRecords() {
    if (!state.db) return Promise.resolve([]);

    return new Promise((resolve, reject) => {
      const request = getStore().getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  function getDirectoryRecord(id) {
    return new Promise((resolve, reject) => {
      const request = getStore().get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function saveDirectoryRecord(handle, mediaItems) {
    const records = await getAllDirectoryRecords();
    let existing = null;
    for (const record of records) {
      if (record.handle?.isSameEntry && (await record.handle.isSameEntry(handle))) {
        existing = record;
        break;
      }
    }

    const sampleItems = Array.isArray(mediaItems) ? mediaItems : [];
    const nextRecord = {
      ...existing,
      id: existing?.id || createRecordId(),
      handle,
      lastOpened: Date.now(),
      mediaCount: sampleItems.length,
      mediaSample: buildLocalMediaSample(sampleItems),
      name: handle.name,
      serverDirectoryId: existing?.serverDirectoryId || "",
      serverPath: existing?.serverPath || "",
      shared: Boolean(existing?.shared),
      sharePending: false,
    };

    await putDirectoryRecord(nextRecord);
  }

  async function putDirectoryRecord(record) {
    if (!state.db) return Promise.resolve();

    await new Promise((resolve, reject) => {
      const request = getStore("readwrite").put(record);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async function deleteDirectoryRecord(id) {
    if (!state.db) return;

    await new Promise((resolve, reject) => {
      const request = getStore("readwrite").delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async function renderRecentDirectories() {
    const localRecords = state.db ? await getAllDirectoryRecords() : [];
    const records = localRecords.sort(
      (a, b) => b.lastOpened - a.lastOpened,
    );
    const serverRecords = [...state.serverDirectories].sort(
      (a, b) => (b.lastOpened || 0) - (a.lastOpened || 0),
    );
    const visibleServerIds = new Set(serverRecords.map((record) => record.id));
    const visibleLocalRecords = records.filter(
      (record) => !record.serverDirectoryId || !visibleServerIds.has(record.serverDirectoryId),
    );
    els.recentList.innerHTML = "";

    if (!visibleLocalRecords.length && !serverRecords.length) {
      const empty = document.createElement("div");
      empty.className = "recent-empty";
      empty.textContent = state.serverModeAvailable
        ? "暂无目录"
        : "暂无目录，服务器模式需用 server.py 启动";
      els.recentList.append(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    serverRecords.forEach((record) => {
      fragment.append(createServerRecentItem(record));
    });
    visibleLocalRecords.forEach((record) => {
      fragment.append(createLocalRecentItem(record));
    });

    els.recentList.append(fragment);
  }

  async function clearRecentDirectories() {
    let clearedLocalRecords = false;
    if (state.db) {
      await new Promise((resolve, reject) => {
        const request = getStore("readwrite").clear();
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
      clearedLocalRecords = true;
    }

    await renderRecentDirectories();
    setPermissionStatus(
      clearedLocalRecords
        ? "已清空本机目录记录，服务器目录保留"
        : "没有可清空的本机目录记录",
    );
  }

  async function removeServerRecentDirectory(id) {
    const record = state.serverDirectories.find((entry) => entry.id === id);
    if (!record) return;
    if (!state.serverCanManage || !record.canManage) {
      setPermissionStatus("当前设备没有移除电脑目录的权限");
      return;
    }
    if (!window.confirm(`从最近目录移除“${record.name}”？不会删除电脑上的文件。`)) {
      return;
    }

    try {
      const response = await fetch(`/api/server-directories/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "移除目录失败");
      }

      state.serverDirectories = state.serverDirectories.filter((entry) => entry.id !== id);
      await removeLinkedLocalDirectoryRecords(record);
      await renderRecentDirectories();
      setPermissionStatus(`已从最近目录移除“${record.name}”，电脑上的文件未删除`);
    } catch (error) {
      console.error(error);
      setPermissionStatus(error.message || "移除目录失败");
    }
  }

  async function removeLocalRecentDirectory(id) {
    if (!state.db) {
      setPermissionStatus("当前浏览器没有可移除的本机目录记录");
      return;
    }

    const record = await getDirectoryRecord(id);
    if (!record) return;
    if (!window.confirm(`从最近目录移除“${record.name}”？不会删除磁盘上的文件。`)) {
      return;
    }

    await deleteDirectoryRecord(id);
    await renderRecentDirectories();
    setPermissionStatus(`已从最近目录移除“${record.name}”，磁盘上的文件未删除`);
  }

  async function removeLinkedLocalDirectoryRecords(serverDirectory) {
    if (!state.db) return;

    const records = await getAllDirectoryRecords();
    await Promise.all(
      records
        .filter(
          (record) =>
            record.serverDirectoryId === serverDirectory.id ||
            (serverDirectory.path && record.serverPath === serverDirectory.path),
        )
        .map((record) => deleteDirectoryRecord(record.id)),
    );
  }

  function createServerRecentItem(record) {
    const wrapper = document.createElement("div");
    wrapper.className = "recent-item server";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "recent-main";
    button.dataset.serverRecentId = record.id;

    const name = document.createElement("span");
    name.className = "recent-name";
    name.textContent = record.name;

    const meta = document.createElement("span");
    meta.className = "recent-meta";

    const badge = document.createElement("span");
    badge.className = "source-badge";
    badge.textContent = "电脑";

    const count = document.createElement("span");
    count.className = "recent-count";
    count.textContent = `${record.mediaCount || 0} 项`;

    const date = document.createElement("span");
    date.className = "recent-date";
    date.textContent = formatDate(record.lastOpened);

    meta.append(badge, count, date);
    button.append(name, meta);
    wrapper.append(button);

    const actions = document.createElement("div");
    actions.className = "recent-actions";

    const label = document.createElement("label");
    label.className = "share-toggle";
    label.title = record.canManage ? "允许手机访问" : "共享状态";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(record.shared);
    checkbox.disabled = !record.canManage;
    checkbox.dataset.serverShareId = record.id;

    const text = document.createElement("span");
    text.textContent = "共享";

    label.append(checkbox, text);
    actions.append(label, createRecentRemoveButton("server", record));
    wrapper.append(actions);
    return wrapper;
  }

  function createLocalRecentItem(record) {
    const wrapper = document.createElement("div");
    wrapper.className = "recent-item local";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "recent-main";
    button.dataset.localRecentId = record.id;

    const name = document.createElement("span");
    name.className = "recent-name";
    name.textContent = record.name;

    const meta = document.createElement("span");
    meta.className = "recent-meta";

    const badge = document.createElement("span");
    badge.className = "source-badge local";
    badge.textContent = "本机";

    const count = document.createElement("span");
    count.className = "recent-count";
    count.textContent = `${record.mediaCount || 0} 项`;

    const date = document.createElement("span");
    date.className = "recent-date";
    date.textContent = formatDate(record.lastOpened);

    meta.append(badge, count, date);
    button.append(name, meta);

    const linkedDirectory = findLinkedServerDirectory(record);
    const actions = document.createElement("div");
    actions.className = "recent-actions";

    const label = document.createElement("label");
    label.className = "share-toggle";
    label.title = !state.serverModeAvailable || !state.serverCanManage
      ? "服务器模式不可用"
      : linkedDirectory
        ? "允许手机访问"
        : "勾选后自动共享给手机访问";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(linkedDirectory?.shared);
    checkbox.disabled = !state.serverModeAvailable || !state.serverCanManage;
    checkbox.dataset.localShareId = record.id;

    const text = document.createElement("span");
    text.textContent = "共享";

    label.append(checkbox, text);
    actions.append(label, createRecentRemoveButton("local", record));
    wrapper.append(button, actions);
    return wrapper;
  }

  function createRecentRemoveButton(kind, record) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-button recent-remove-button";
    button.title = kind === "audiobook" ? "从书架移除" : "从最近目录移除";
    button.setAttribute(
      "aria-label",
      `${button.title} ${record.name || record.title || ""}`,
    );
    if (kind === "audiobook") {
      button.dataset.removeAudiobookId = record.id;
    } else {
      button.dataset[kind === "server" ? "removeServerRecentId" : "removeLocalRecentId"] = record.id;
    }
    button.disabled = kind === "server" && (!state.serverCanManage || !record.canManage);
    button.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6h18" />
        <path d="M8 6V4h8v2" />
        <path d="M19 6l-1 14H6L5 6" />
        <path d="M10 11v5" />
        <path d="M14 11v5" />
      </svg>
    `;
    return button;
  }

  function formatDate(timestamp) {
    if (!timestamp) return "";
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(timestamp));
  }
})();
