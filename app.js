(() => {
  const DB_NAME = "local-media-player";
  const DB_VERSION = 1;
  const STORE_NAME = "recent-directories";
  const LRCLIB_SEARCH_URL = "https://lrclib.net/api/search";
  const VOLUME_STORAGE_KEY = "local-media-player-volume";
  const MUTED_STORAGE_KEY = "local-media-player-muted";
  const GLOBAL_LYRIC_HINT_KEY = "local-media-player-global-lyric-hint";
  const TRACK_LYRIC_HINTS_KEY = "local-media-player-track-lyric-hints";
  const LOCAL_SHARE_SAMPLE_LIMIT = 24;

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
    reloadLyricsButton: document.querySelector("#reloadLyricsButton"),
    searchInput: document.querySelector("#searchInput"),
    seekSlider: document.querySelector("#seekSlider"),
    serverLibraryForm: document.querySelector("#serverLibraryForm"),
    serverPathInput: document.querySelector("#serverPathInput"),
    trackLyricHint: document.querySelector("#trackLyricHint"),
    trackPath: document.querySelector("#trackPath"),
    trackTitle: document.querySelector("#trackTitle"),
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
    pendingLocalShareRecordId: "",
    syncedLyricIndex: -1,
    trackLyricHints: {},
    activeServerDirectory: null,
    activeUrlIsObject: false,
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
    updateLanAddress();
    showEmptyPlayer();
    setPlaybackButtons();
    updatePlaybackControls();

    if (!("showDirectoryPicker" in window)) {
      setPermissionStatus("当前浏览器可选择文件，无法缓存目录或写入歌词");
    }

    await refreshServerDirectories();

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
    els.pickDirectoryButton.addEventListener("click", pickDirectory);
    els.fallbackFileInput.addEventListener("change", () => {
      openFallbackFiles(els.fallbackFileInput.files);
      els.fallbackFileInput.value = "";
    });
    els.serverLibraryForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      await addServerDirectory();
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
      if (!state.activeItem || event.target.closest("button,input")) return;
      togglePlayPause();
    });

    [els.audioPlayer, els.videoPlayer].forEach((player) => {
      player.addEventListener("ended", handleMediaEnded);
      player.addEventListener("timeupdate", () => {
        updateSyncedLyrics();
        updatePlaybackControls();
      });
      player.addEventListener("loadedmetadata", () => {
        if (!state.activeItem || player !== state.activeMedia) return;
        state.activeItem.duration = Number.isFinite(player.duration)
          ? player.duration
          : null;
        updateDurationInList(state.activeItem);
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
      player.addEventListener("pause", updatePlaybackControls);
      player.addEventListener("volumechange", updateVolumeControls);
    });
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
      const typeMatches = state.selectedType === "all" || item.type === state.selectedType;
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
      empty.textContent = state.mediaItems.length ? "没有匹配的媒体" : "请选择媒体目录";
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
      icon.className = `media-icon ${item.type}`;
      icon.innerHTML = getMediaIcon(item.type);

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
      duration.textContent = formatDuration(item.duration);

      button.append(icon, text, duration);
      fragment.append(button);
    });

    els.mediaList.append(fragment);
  }

  async function playItem(item, options = {}) {
    try {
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

      if (item.type === "audio") {
        ensureLyricsFor(item);
      } else {
        clearLyrics("视频无歌词");
      }
      updatePlaybackControls();
    } catch (error) {
      console.error(error);
      setPermissionStatus("媒体加载失败");
    }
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
      setPermissionStatus(
        state.canWrite ? "正在播放，可下载歌词" : "正在播放，目录只读",
      );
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
    if (state.activeItem?.type !== "audio") return;
    await ensureLyricsFor(state.activeItem, { force: true });
  }

  async function ensureLyricsFor(item, options = {}) {
    if (item.type !== "audio") return;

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
    const candidates = await searchLyrics(inferred, item.duration, hints);
    if (!candidates.length) return null;

    const ranked = candidates
      .map((candidate) => ({
        candidate,
        score: scoreCandidate(candidate, inferred, item.duration, hints),
      }))
      .sort((a, b) => b.score - a.score);

    const best = ranked.find(({ candidate }) => {
      const lyrics = getCandidateLyrics(candidate);
      return lyrics && !candidate.instrumental;
    });

    if (!best) return null;
    return {
      candidate: best.candidate,
      lyrics: normalizeLyricsText(getCandidateLyrics(best.candidate)),
    };
  }

  async function searchLyrics(inferred, duration, hints) {
    const urls = buildLyricsSearchUrls(inferred, duration, hints);
    const allResults = [];
    const seen = new Set();

    for (const url of urls) {
      try {
        const response = await fetch(url, {
          headers: { Accept: "application/json" },
        });
        if (!response.ok) continue;
        const results = await response.json();
        if (!Array.isArray(results)) continue;
        results.forEach((result) => {
          const key = result.id || `${result.artistName}-${result.name}-${result.albumName}`;
          if (seen.has(key)) return;
          seen.add(key);
          allResults.push(result);
        });
        if (allResults.some((result) => getCandidateLyrics(result))) {
          break;
        }
      } catch (error) {
        console.warn("歌词查询失败", error);
      }
    }

    return allResults;
  }

  function buildLyricsSearchUrls(inferred, duration, hints = []) {
    const urls = [];
    const addUrl = (url) => {
      const href = url.toString();
      if (!urls.includes(href)) urls.push(href);
    };
    const hintTexts = uniqueWords(hints);
    const artistHints = uniqueWords([
      ...hintTexts,
      inferred.artist,
    ]);

    const precise = new URL(LRCLIB_SEARCH_URL);
    precise.searchParams.set("track_name", inferred.title);
    if (artistHints[0]) {
      precise.searchParams.set("artist_name", artistHints[0]);
    }
    if (Number.isFinite(duration)) {
      precise.searchParams.set("duration", String(Math.round(duration)));
    }
    addUrl(precise);

    if (inferred.artist && artistHints[0] !== inferred.artist) {
      const artistPrecise = new URL(LRCLIB_SEARCH_URL);
      artistPrecise.searchParams.set("track_name", inferred.title);
      artistPrecise.searchParams.set("artist_name", inferred.artist);
      addUrl(artistPrecise);
    }

    if (hintTexts.length) {
      const hinted = new URL(LRCLIB_SEARCH_URL);
      hinted.searchParams.set("q", uniqueWords([...hintTexts, inferred.title]).join(" "));
      addUrl(hinted);
    }

    const fuzzy = new URL(LRCLIB_SEARCH_URL);
    fuzzy.searchParams.set("q", uniqueWords([...hints, inferred.artist, inferred.title]).join(" "));
    addUrl(fuzzy);

    const titleOnly = new URL(LRCLIB_SEARCH_URL);
    titleOnly.searchParams.set("q", inferred.title);
    addUrl(titleOnly);

    return urls;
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

    const separatorMatch = clean.match(/^(.+?)\s+[-–—－]\s+(.+)$/);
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

  function scoreCandidate(candidate, inferred, duration, hints = []) {
    const candidateTitle = candidate.trackName || candidate.name || "";
    const candidateArtist = candidate.artistName || "";
    const candidateAlbum = candidate.albumName || "";
    const wantedTitle = normalizeSearchText(inferred.title);
    const wantedArtist = normalizeSearchText(inferred.artist);
    const foundTitle = normalizeSearchText(candidateTitle);
    const foundArtist = normalizeSearchText(candidateArtist);
    const foundAlbum = normalizeSearchText(candidateAlbum);
    let score = 0;

    if (foundTitle === wantedTitle) score += 6;
    else if (foundTitle.includes(wantedTitle) || wantedTitle.includes(foundTitle)) score += 3;

    if (wantedArtist) {
      if (foundArtist === wantedArtist) score += 5;
      else if (foundArtist.includes(wantedArtist) || wantedArtist.includes(foundArtist)) score += 2;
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
    if (candidate.instrumental) score -= 5;

    return score;
  }

  function describeLyricsMatch(candidate) {
    if (!candidate) return "";
    const artist = normalizeHintText(candidate.artistName || "");
    const title = normalizeHintText(candidate.trackName || candidate.name || "");
    if (artist && title) return `${artist} - ${title}`;
    return artist || title;
  }

  function getLyricSearchHints(item) {
    return uniqueWords([
      state.globalLyricHint,
      state.trackLyricHints[getTrackHintKey(item)],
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
    return String(text || "")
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
    updatePlaybackControls();
  }

  function updateLyricDownloadButton() {
    const isAudio = state.activeItem?.type === "audio";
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

  function updateDurationInList(item) {
    const node = els.mediaList.querySelector(`[data-duration-for="${CSS.escape(item.id)}"]`);
    if (node) node.textContent = formatDuration(item.duration);
  }

  function updateLibrarySummary() {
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
    wrapper.append(label);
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
    wrapper.append(button, label);
    return wrapper;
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
