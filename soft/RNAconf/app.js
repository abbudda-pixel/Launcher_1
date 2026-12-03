(function() {
  let segmenter = null;
  let isModelReady = false;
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

  async function initAI() {
    try {
      if (typeof SelfieSegmentation === "undefined") {
        setStatus("error", "Не удалось подключить библиотеку ИИ");
        return;
      }
      setStatus("loading", "Загрузка нейросети вырезки фона...");
      segmenter = new SelfieSegmentation({
        locateFile: (file) => "https://jsdelivr.net" + file
      });
      segmenter.setOptions({ modelSelection: 1 });
      segmenter.onResults(onSegmentResults);
      await segmenter.initialize();
      isModelReady = true;
      setStatus("ready", "Модель готова к работе");
    } catch (e) {
      console.error(e);
      setStatus("error", "Ошибка инициализации ИИ: " + e.message);
    }
  }

  function onSegmentResults(results) {
    if (!originalImg) return;
    const w = originalImg.naturalWidth;
    const h = originalImg.naturalHeight;
    cutoutCanvas = document.createElement("canvas");
    cutoutCanvas.width = w;
    cutoutCanvas.height = h;
    const cCtx = cutoutCanvas.getContext("2d");
    const blurPx = parseInt(controls.feather.value, 10);

    cCtx.save();
    if (blurPx > 0) cCtx.filter = "blur(" + blurPx + "px)";
    cCtx.drawImage(results.segmentationMask, 0, 0, w, h);
    cCtx.restore();

    cCtx.globalCompositeOperation = "source-in";
    cCtx.drawImage(originalImg, 0, 0, w, h);
    cCtx.globalCompositeOperation = "source-over";

    placeholder.style.display = "none";
    canvas.style.display = "block";
    render();
    setStatus("ready", "Фон удалён, портрет готов");
  }

  function loadSingleImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Ошибка загрузки"));
      img.src = src;
    });
  }

  async function loadImageSmart(url, isExternalUrl) {
    if (!isExternalUrl) return await loadSingleImage(url);
    const proxies = [
      url,
      "https://corsproxy.io?" + encodeURIComponent(url),
      "https://allorigins.win" + encodeURIComponent(url)
    ];
    for (let i = 0; i < proxies.length; i++) {
      try {
        return await loadSingleImage(proxies[i]);
      } catch (e) {
        if (i === proxies.length - 1) {
          throw new Error("Сервер картинки блокирует загрузку. Сохраните фото на диск и загрузите файлом.");
        }
      }
    }
  }

  async function processPortrait(src, isUrl) {
    try {
      setStatus("loading", "Загрузка изображения...");
      originalImg = await loadImageSmart(src, isUrl);
      if (!isModelReady) {
        setStatus("loading", "Ожидание запуска нейросети...");
        await initAI();
      }
      if (isModelReady && segmenter) {
        setStatus("loading", "Нейросеть вырезает портрет...");
        await segmenter.send({ image: originalImg });
      } else {
        setStatus("error", "Модель ИИ не ответила — попробуйте обновить страницу");
      }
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
    const cy = H - radius - 20;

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
  controls.feather.addEventListener("input", async () => {
    labels.feather.textContent = controls.feather.value + " px";
    if (originalImg && isModelReady) await segmenter.send({ image: originalImg });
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

  document.getElementById("reprocessBtn").addEventListener("click", async () => {
    if (!originalImg || !isModelReady) return;
    setStatus("loading", "Пересчёт вырезки...");
    await segmenter.send({ image: originalImg });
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

  initAI();
})();