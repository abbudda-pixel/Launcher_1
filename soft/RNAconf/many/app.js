(function() {
  let originalImg = null;
  let cutoutCanvas = null;
  let customBgImg = null;
  let viewMode = "result";

  const canvas = document.getElementById("outputCanvas");
  const ctx = canvas.getContext("2d");
  const placeholder = document.getElementById("placeholder");
  const statusDot = document.getElementById("statusDot");
  const statusText = document.getElementById("statusText");

  const controls = {
    scale: document.getElementById("scaleRange"),
    offsetX: document.getElementById("offsetXRange"),
    offsetY: document.getElementById("offsetYRange"),
    circleSize: document.getElementById("circleSizeRange"),
    feather: document.getElementById("featherRange"),
    popOut: document.getElementById("popOutCheck"),
    outerBg: document.getElementById("outerBgCheck")
  };

  const labels = {
    scale: document.getElementById("scaleVal"),
    offsetX: document.getElementById("offsetXVal"),
    offsetY: document.getElementById("offsetYVal"),
    circleSize: document.getElementById("circleSizeVal"),
    feather: document.getElementById("featherVal")
  };

  function setStatus(state, text) {
    statusDot.className = "dot " + state;
    statusText.textContent = text;
  }

  function tryLoadDirectImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("CORS error"));
      img.src = src;
    });
  }

  function blobToImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => reject(new Error("Ошибка чтения изображения"));
      img.src = url;
    });
  }

  async function loadImageSmart(inputUrl, isExternal) {
    if (!isExternal) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Не удалось открыть файл"));
        img.src = inputUrl;
      });
    }

    const encoded = encodeURIComponent(inputUrl);
    const noProto = encodeURIComponent(inputUrl.replace(/^https?:\/\//i, ""));

    // 1. Пробуем прямую загрузку через тег Image (как в flags_converter)
    const imgCandidates = [
      inputUrl,
      "https://wsrv.nl" + noProto + "&output=png&n=-1",
      "https://weserv.nl" + noProto + "&output=png"
    ];

    for (let i = 0; i < imgCandidates.length; i++) {
      try {
        return await tryLoadDirectImg(imgCandidates[i]);
      } catch (e) {
        // идём дальше
      }
    }

    // 2. Пробуем через fetch-прокси
    const fetchCandidates = [
      "https://allorigins.win" + encoded,
      "https://codetabs.com" + encoded,
      "https://corsproxy.io?" + encoded
    ];

    for (let i = 0; i < fetchCandidates.length; i++) {
      try {
        const resp = await fetch(fetchCandidates[i]);
        if (!resp.ok) continue;
        const blob = await resp.blob();
        if (blob.size < 400) continue;
        return await blobToImage(blob);
      } catch (e) {
        // идём дальше
      }
    }

    throw new Error("Сервер картинки заблокировал доступ. Сохраните фото на ПК и выберите файлом.");
  }

  // Деликатная вырезка однотонного фона без закрашивания лица и одежды
  function autoCutoutPortrait(img) {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = w;
    srcCanvas.height = h;
    const sCtx = srcCanvas.getContext("2d");
    sCtx.drawImage(img, 0, 0);

    const sliderVal = parseInt(controls.feather.value, 10);
    // При 0px возвращаем исходник без изменений
    if (sliderVal === 0) return srcCanvas;

    const imgData = sCtx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // Если картинка уже имеет прозрачность (PNG), оставляем как есть
    let hasAlpha = false;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] < 240) { hasAlpha = true; break; }
    }
    if (hasAlpha) return srcCanvas;

    function getPixel(x, y) {
      const idx = (y * w + x) * 4;
      return [data[idx], data[idx + 1], data[idx + 2]];
    }

    // Берём цвет фона только из самых верхних углов (1,1) и (w-2, 1)
    const c1 = getPixel(1, 1);
    const c2 = getPixel(w - 2, 1);
    const bgR = (c1[0] + c2[0]) / 2;
    const bgG = (c1[1] + c2[1]) / 2;
    const bgB = (c1[2] + c2[2]) / 2;

    // Безопасный диапазон допуска: от 4 (при 1px) до 31 (при 10px)
    const tolerance = 1 + sliderVal * 3;
    const softBand = 8;

    const visited = new Uint8Array(w * h);
    const alphaMask = new Float32Array(w * h);
    alphaMask.fill(1.0);

    function colorDist(idx) {
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      return Math.sqrt(dr * dr + dg * dg + db * db);
    }

    // Запускаем волну только с верхних левого и правого углов
    const stack = [1 * w + 1, 1 * w + (w - 2)];

    while (stack.length > 0) {
      const pos = stack.pop();
      if (visited[pos]) continue;
      visited[pos] = 1;

      const idx = pos * 4;
      const dist = colorDist(idx);

      if (dist <= tolerance + softBand) {
        alphaMask[pos] = dist <= tolerance ? 0 : (dist - tolerance) / softBand;

        const x = pos % w;
        const y = (pos - x) / w;
        // Ограничиваем глубину проникновения вниз до 80% высоты, чтобы не задеть светлую рубашку снизу
        if (y < Math.floor(h * 0.8)) {
          if (x > 0 && !visited[pos - 1]) stack.push(pos - 1);
          if (x < w - 1 && !visited[pos + 1]) stack.push(pos + 1);
          if (y > 0 && !visited[pos - w]) stack.push(pos - w);
          if (y < h - 1 && !visited[pos + w]) stack.push(pos + w);
        }
      }
    }

    for (let i = 0; i < w * h; i++) {
      data[i * 4 + 3] = Math.round(data[i * 4 + 3] * alphaMask[i]);
    }

    sCtx.putImageData(imgData, 0, 0);
    return srcCanvas;
  }

  async function processPortrait(src, isUrl) {
    try {
      setStatus("loading", "Загрузка и обработка портрета...");
      originalImg = await loadImageSmart(src, isUrl);
      cutoutCanvas = autoCutoutPortrait(originalImg);
      placeholder.style.display = "none";
      canvas.style.display = "block";
      render();
      setStatus("ready", "Портрет загружен");
    } catch (err) {
      setStatus("error", err.message);
    }
  }
  function detectHeadBounds(cCanvas) {
  const w = cCanvas.width, h = cCanvas.height;
  const data = cCanvas.getContext("2d").getImageData(0, 0, w, h).data;
  let minX = w, maxX = 0, minY = h, found = false;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      if (data[(y * w + x) * 4 + 3] > 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        found = true;
      }
    }
  }
  return found ? { centerX: (minX + maxX) / 2, topY: minY } : { centerX: w / 2, topY: 0 };
}

function drawAvatarToCanvas(tCanvas, imgObj, cutObj, forceWhite) {
  const tCtx = tCanvas.getContext("2d");
  const W = tCanvas.width, H = tCanvas.height;
  tCtx.clearRect(0, 0, W, H);
  if (forceWhite || controls.outerBg.checked) { tCtx.fillStyle = "#ffffff"; tCtx.fillRect(0, 0, W, H); }

  const radius = (W * (parseInt(controls.circleSize.value, 10) / 100)) / 2;
  const cx = W / 2, cy = H / 2;

  tCtx.save();
  tCtx.beginPath();
  tCtx.arc(cx, cy, radius, 0, Math.PI * 2);
  tCtx.closePath();
  tCtx.clip();

  if (customBgImg) {
    const r = Math.max((radius * 2) / customBgImg.naturalWidth, (radius * 2) / customBgImg.naturalHeight);
    tCtx.drawImage(customBgImg, cx - (customBgImg.naturalWidth * r) / 2, cy - (customBgImg.naturalHeight * r) / 2, customBgImg.naturalWidth * r, customBgImg.naturalHeight * r);
  } else {
    const grad = tCtx.createLinearGradient(cx, cy - radius, cx, cy + radius);
    grad.addColorStop(0, document.getElementById("bgTopColor").value);
    grad.addColorStop(1, document.getElementById("bgBottomColor").value);
    tCtx.fillStyle = grad;
    tCtx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  }

  const shBlur = parseInt(document.getElementById("innerShadowRange").value, 10);
  if (shBlur > 0) {
    tCtx.save();
    tCtx.beginPath();
    tCtx.arc(cx, cy, radius + shBlur, 0, Math.PI * 2);
    tCtx.arc(cx, cy, radius, 0, Math.PI * 2, true);
    tCtx.shadowColor = "rgba(0,0,0,0.6)";
    tCtx.shadowBlur = shBlur;
    tCtx.fill();
    tCtx.restore();
  }
  tCtx.restore();

  if (cutObj) {
    const scale = parseInt(controls.scale.value, 10) / 100;
    const offX = parseInt(controls.offsetX.value, 10);
    const offY = parseInt(controls.offsetY.value, 10);
    const baseFit = (radius * 2) / Math.min(cutObj.width, cutObj.height);
    const drawW = cutObj.width * baseFit * scale;
    const drawH = cutObj.height * baseFit * scale;
    let drawX = cx - drawW / 2 + offX;
    let drawY = cy - drawH / 2 + offY;

    if (document.getElementById("autoCenterCheck").checked) {
      const b = detectHeadBounds(cutObj);
      const targetTop = controls.popOut.checked ? (cy - radius - radius * 0.06) : (cy - radius + radius * 0.08);
      drawX = cx - b.centerX * baseFit * scale + offX;
      drawY = targetTop - b.topY * baseFit * scale + offY;
    }

    tCtx.save();
    tCtx.beginPath();
    if (controls.popOut.checked) {
      tCtx.moveTo(0, 0); tCtx.lineTo(W, 0); tCtx.lineTo(W, cy);
      tCtx.arc(cx, cy, radius, 0, Math.PI, false); tCtx.lineTo(0, cy);
    } else {
      tCtx.arc(cx, cy, radius, 0, Math.PI * 2);
    }
    tCtx.closePath();
    tCtx.clip();
    tCtx.drawImage(cutObj, drawX, drawY, drawW, drawH);
    tCtx.restore();
  }

  const bW = parseInt(document.getElementById("borderWidthRange").value, 10);
  if (bW > 0) {
    tCtx.save();
    tCtx.beginPath();
    tCtx.arc(cx, cy, radius - bW / 2, 0, controls.popOut.checked ? Math.PI : Math.PI * 2, false);
    tCtx.strokeStyle = document.getElementById("borderColor").value;
    tCtx.lineWidth = bW;
    tCtx.stroke();
    tCtx.restore();
  }
}

function render() {
  if (!originalImg) return;
  if (viewMode === "original") {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const r = Math.min(canvas.width / originalImg.naturalWidth, canvas.height / originalImg.naturalHeight);
    ctx.drawImage(originalImg, (canvas.width - originalImg.naturalWidth * r) / 2, (canvas.height - originalImg.naturalHeight * r) / 2, originalImg.naturalWidth * r, originalImg.naturalHeight * r);
    return;
  }
  drawAvatarToCanvas(canvas, originalImg, cutoutCanvas, false);
}
("input", () => { labels.scale.textContent = controls.scale.value + "%"; render(); });
  controls.offsetX.addEventListener("input", () => { labels.offsetX.textContent = controls.offsetX.value + " px"; render(); });
  controls.offsetY.addEventListener("input", () => { labels.offsetY.textContent = controls.offsetY.value + " px"; render(); });
  controls.circleSize.addEventListener("input", () => { labels.circleSize.textContent = controls.circleSize.value + "%"; render(); });
  controls.feather.addEventListener("input", () => {
    labels.feather.textContent = controls.feather.value + " px";
    if (originalImg) {
      cutoutCanvas = autoCutoutPortrait(originalImg);
      render();
    }
  });
  controls.popOut.addEventListener("change", render);
  controls.outerBg.addEventListener("change", render);

  document.getElementById("loadPhotoUrlBtn").addEventListener("click", () => {
    const url = document.getElementById("photoUrlInput").value.trim();
    if (url) processPortrait(url, true);
  });

   let activeFiles = [];

  function updateWorkspaceMode() {
    const isBatch = activeFiles.length > 1;
    document.getElementById("singleExportGroup").style.display = isBatch ? "none" : "flex";
    document.getElementById("batchExportGroup").style.display = isBatch ? "flex" : "none";
    document.getElementById("exportModeHint").textContent = isBatch
      ? "Пакетный режим (" + activeFiles.length + " фото) • Настройте стиль по 1-му кадру"
      : "Одиночный режим • 800 × 800 px";
    document.getElementById("uploadLabelText").textContent = activeFiles.length > 0
      ? "Выбрано файлов: " + activeFiles.length + " (нажмите, чтобы заменить)"
      : "Выбрать 1 или несколько фото с устройства";
  }

  document.getElementById("photoFileInput").addEventListener("change", (e) => {
    activeFiles = Array.from(e.target.files || []);
    if (!activeFiles.length) return;
    updateWorkspaceMode();
    const reader = new FileReader();
    reader.onload = (ev) => {
      processPortrait(ev.target.result, false);
      if (activeFiles.length > 1) {
        setStatus("ready", "Пакет из " + activeFiles.length + " фото загружен (предпросмотр: " + activeFiles[0].name + ")");
      }
    };
    reader.readAsDataURL(activeFiles[0]);
  });

  document.getElementById("loadPhotoUrlBtn").addEventListener("click", () => {
    const url = document.getElementById("photoUrlInput").value.trim();
    if (!url) return;
    activeFiles = [];
    updateWorkspaceMode();
    processPortrait(url, true);
  });

  document.getElementById("loadBgUrlBtn").addEventListener("click", async () => {
    const url = document.getElementById("bgUrlInput").value.trim();
    if (!url) return;
    try { setStatus("loading", "Загрузка фона..."); customBgImg = await loadImageSmart(url, true); render(); setStatus("ready", "Фон обновлён"); } catch (err) { setStatus("error", err.message); }
  });

  document.getElementById("bgFileInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => { customBgImg = await loadImageSmart(ev.target.result, false); render(); };
    reader.readAsDataURL(file);
  });

  document.getElementById("resetBgBtn").addEventListener("click", () => {
    customBgImg = null;
    document.getElementById("bgUrlInput").value = "";
    document.getElementById("bgTopColor").value = "#f2f2f2";
    document.getElementById("bgTopHex").value = "#f2f2f2";
    document.getElementById("bgBottomColor").value = "#a6a6a6";
    document.getElementById("bgBottomHex").value = "#a6a6a6";
    render();
  });

  const tabResult = document.getElementById("tabResult");
  const tabOriginal = document.getElementById("tabOriginal");
  tabResult.addEventListener("click", () => { viewMode = "result"; tabResult.classList.add("active"); tabOriginal.classList.remove("active"); render(); });
  tabOriginal.addEventListener("click", () => { viewMode = "original"; tabOriginal.classList.add("active"); tabResult.classList.remove("active"); render(); });

  function downloadSingle(format) {
    if (!originalImg) return;
    const temp = document.createElement("canvas");
    temp.width = 800; temp.height = 800;
    drawAvatarToCanvas(temp, originalImg, cutoutCanvas, format === "jpeg");
    const mime = format === "jpeg" ? "image/jpeg" : "image/png";
    const link = document.createElement("a");
    const baseName = activeFiles.length === 1 ? activeFiles[0].name.replace(/\.[^/.]+$/, "") : "speaker-avatar";
    link.download = baseName + "." + (format === "jpeg" ? "jpg" : "png");
    link.href = temp.toDataURL(mime, 0.95);
    link.click();
  }

  document.getElementById("downloadPngBtn").addEventListener("click", () => downloadSingle("png"));
  document.getElementById("downloadJpgBtn").addEventListener("click", () => downloadSingle("jpeg"));

  function bindHex(pId, hId) {
    const p = document.getElementById(pId), h = document.getElementById(hId);
    p.addEventListener("input", () => { h.value = p.value; render(); });
    h.addEventListener("input", () => {
      let v = h.value.trim(); if (!v.startsWith("#")) v = "#" + v;
      if (/^#[0-9A-Fa-f]{6}$/.test(v)) { p.value = v; render(); }
    });
  }
  bindHex("bgTopColor", "bgTopHex");
  bindHex("bgBottomColor", "bgBottomHex");
  bindHex("borderColor", "borderHex");

  document.getElementById("borderWidthRange").addEventListener("input", (e) => { document.getElementById("borderWidthVal").textContent = e.target.value + " px"; render(); });
  document.getElementById("innerShadowRange").addEventListener("input", (e) => { document.getElementById("innerShadowVal").textContent = e.target.value + " px"; render(); });
  document.getElementById("autoCenterCheck").addEventListener("change", render);

  document.getElementById("runBatchBtn").addEventListener("click", async () => {
    if (activeFiles.length < 2) return;
    const fmt = document.getElementById("batchFormatSelect").value;
    const target = document.getElementById("batchTargetSelect").value;
    const ext = fmt === "jpeg" ? "jpg" : "png", mime = fmt === "jpeg" ? "image/jpeg" : "image/png";

    let dir = null;
    if (target === "folder" && "showDirectoryPicker" in window) {
      try { dir = await window.showDirectoryPicker({ mode: "readwrite" }); } catch (e) { setStatus("error", "Выбор папки отменён"); return; }
    }
    const zip = dir ? null : new JSZip();
    const wCanvas = document.createElement("canvas"); wCanvas.width = 800; wCanvas.height = 800;

    for (let i = 0; i < activeFiles.length; i++) {
      const f = activeFiles[i];
      const outName = f.name.replace(/\.[^/.]+$/, "") + "." + ext;
      setStatus("loading", "Обработка " + (i + 1) + "/" + activeFiles.length + ": " + f.name);
      const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
      const img = await loadImageSmart(dataUrl, false);
      const cut = autoCutoutPortrait(img);
      drawAvatarToCanvas(wCanvas, img, cut, fmt === "jpeg");
      const blob = await new Promise((res) => wCanvas.toBlob(res, mime, 0.95));
      if (dir) {
        const fh = await dir.getFileHandle(outName, { create: true });
        const wr = await fh.createWritable(); await wr.write(blob); await wr.close();
      } else { zip.file(outName, blob); }
    }
    if (zip) {
      const zBlob = await zip.generateAsync({ type: "blob" });
      const a = document.createElement("a"); a.download = "speakers_avatars.zip"; a.href = URL.createObjectURL(zBlob); a.click();
      setStatus("ready", "Готово! Скачан архив speakers_avatars.zip (" + activeFiles.length + " файлов)");
    } else {
      setStatus("ready", "Готово! Все " + activeFiles.length + " файлов сохранены в выбранную папку");
    }
  });

  setStatus("ready", "Готов к работе");
})();
