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
  function render() {
    if (!originalImg) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    if (viewMode === "original") {
      const ratio = Math.min(W / originalImg.naturalWidth, H / originalImg.naturalHeight);
      const dw = originalImg.naturalWidth * ratio;
      const dh = originalImg.naturalHeight * ratio;
      ctx.drawImage(originalImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
      return;
    }

    if (controls.outerBg.checked) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);
    }

    const circleRatio = parseInt(controls.circleSize.value, 10) / 100;
    const radius = (W * circleRatio) / 2;
    const cx = W / 2;
    const cy = H / 2;

    // 1. Фон внутри круга
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    if (customBgImg) {
      const bgRatio = Math.max((radius * 2) / customBgImg.naturalWidth, (radius * 2) / customBgImg.naturalHeight);
      const bw = customBgImg.naturalWidth * bgRatio;
      const bh = customBgImg.naturalHeight * bgRatio;
      ctx.drawImage(customBgImg, cx - bw / 2, cy - bh / 2, bw, bh);
    } else {
      const grad = ctx.createLinearGradient(cx, cy - radius, cx, cy + radius);
      grad.addColorStop(0, "#f2f2f2");
      grad.addColorStop(0.55, "#d6d6d6");
      grad.addColorStop(1, "#a6a6a6");
      ctx.fillStyle = grad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    }
    ctx.restore();

    if (!cutoutCanvas) return;

    // 2. Портрет поверх круга
    const scale = parseInt(controls.scale.value, 10) / 100;
    const offX = parseInt(controls.offsetX.value, 10);
    const offY = parseInt(controls.offsetY.value, 10);
    const baseFit = (radius * 2) / Math.min(cutoutCanvas.width, cutoutCanvas.height);
    const drawW = cutoutCanvas.width * baseFit * scale;
    const drawH = cutoutCanvas.height * baseFit * scale;
    const drawX = cx - drawW / 2 + offX;
    const drawY = cy - drawH / 2 + offY;

    ctx.save();
    ctx.beginPath();
    if (controls.popOut.checked) {
      ctx.moveTo(0, 0);
      ctx.lineTo(W, 0);
      ctx.lineTo(W, cy);
      ctx.arc(cx, cy, radius, 0, Math.PI, false);
      ctx.lineTo(0, cy);
    } else {
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.clip();

    ctx.drawImage(cutoutCanvas, drawX, drawY, drawW, drawH);
    ctx.restore();
  }

  controls.scale.addEventListener("input", () => { labels.scale.textContent = controls.scale.value + "%"; render(); });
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

  document.getElementById("photoFileInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => processPortrait(ev.target.result, false);
    reader.readAsDataURL(file);
  });

  document.getElementById("loadBgUrlBtn").addEventListener("click", async () => {
    const url = document.getElementById("bgUrlInput").value.trim();
    if (!url) return;
    try {
      setStatus("loading", "Загрузка фона...");
      customBgImg = await loadImageSmart(url, true);
      render();
      setStatus("ready", "Фон обновлён");
    } catch (err) {
      setStatus("error", err.message);
    }
  });

  document.getElementById("bgFileInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      customBgImg = await loadImageSmart(ev.target.result, false);
      render();
    };
    reader.readAsDataURL(file);
  });

  document.getElementById("resetBgBtn").addEventListener("click", () => {
    customBgImg = null;
    document.getElementById("bgUrlInput").value = "";
    render();
  });

  const tabResult = document.getElementById("tabResult");
  const tabOriginal = document.getElementById("tabOriginal");
  tabResult.addEventListener("click", () => { viewMode = "result"; tabResult.classList.add("active"); tabOriginal.classList.remove("active"); render(); });
  tabOriginal.addEventListener("click", () => { viewMode = "original"; tabOriginal.classList.add("active"); tabResult.classList.remove("active"); render(); });

  document.getElementById("reprocessBtn").addEventListener("click", () => {
    if (!originalImg) return;
    cutoutCanvas = autoCutoutPortrait(originalImg);
    render();
    setStatus("ready", "Пересчёт выполнен");
  });

  function downloadCanvas(format) {
    if (!originalImg) return;
    const prevMode = viewMode;
    viewMode = "result";
    const prevOuter = controls.outerBg.checked;
    if (format === "jpeg" && !prevOuter) controls.outerBg.checked = true;
    render();
    try {
      const mime = format === "jpeg" ? "image/jpeg" : "image/png";
      const link = document.createElement("a");
      link.download = "speaker-avatar." + (format === "jpeg" ? "jpg" : "png");
      link.href = canvas.toDataURL(mime, 0.95);
      link.click();
    } catch (e) {
      setStatus("error", "Ошибка сохранения файла: " + e.message);
    }
    controls.outerBg.checked = prevOuter;
    viewMode = prevMode;
    render();
  }

  document.getElementById("downloadPngBtn").addEventListener("click", () => downloadCanvas("png"));
  document.getElementById("downloadJpgBtn").addEventListener("click", () => downloadCanvas("jpeg"));

  setStatus("ready", "Готов к работе");
})();