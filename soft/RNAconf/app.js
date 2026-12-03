(function() {
  let removeBackgroundFn = null;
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
      setStatus("loading", "Подключение модуля удаления фона...");
      const mod = await import("https://esm.sh");
      removeBackgroundFn = mod.removeBackground || mod.default;
      setStatus("ready", "Модель ИИ готова к работе");
    } catch (e) {
      console.warn("CDN ИИ недоступен, включён режим ручной обрезки:", e);
      setStatus("ready", "Готов к работе (режим без авто-вырезки фона)");
    }
  }

  function blobToImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => reject(new Error("Ошибка чтения изображения"));
      img.src = url;
    });
  }

  async function loadImageAnyWay(inputUrl, isExternal) {
    if (!isExternal) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Не удалось прочитать файл"));
        img.src = inputUrl;
      });
    }

    const candidates = [
      inputUrl,
      "https://allorigins.win" + encodeURIComponent(inputUrl),
      "https://codetabs.com" + encodeURIComponent(inputUrl),
      "https://corsproxy.io?" + encodeURIComponent(inputUrl)
    ];

    for (let i = 0; i < candidates.length; i++) {
      try {
        const resp = await fetch(candidates[i]);
        if (!resp.ok) continue;
        const blob = await resp.blob();
        if (!blob.type.startsWith("image/") && blob.size < 500) continue;
        return await blobToImage(blob);
      } catch (e) {
        // пробуем следующий канал
      }
    }
    throw new Error("Сайт-источник запрещает скачивание по ссылке. Сохраните фото на компьютер и загрузите файлом.");
  }

  async function buildCutout(img) {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const resCanvas = document.createElement("canvas");
    resCanvas.width = w;
    resCanvas.height = h;
    const rCtx = resCanvas.getContext("2d");

    if (removeBackgroundFn) {
      try {
        setStatus("loading", "Нейросеть удаляет фон (при первом запуске ~10 сек)...");
        const tempCanvas = document.createElement("canvas");
        tempCanvas.width = w;
        tempCanvas.height = h;
        tempCanvas.getContext("2d").drawImage(img, 0, 0);
        const srcBlob = await new Promise((res) => tempCanvas.toBlob(res, "image/png"));
        const outBlob = await removeBackgroundFn(srcBlob);
        const cutoutImg = await blobToImage(outBlob);
        const blurPx = parseInt(controls.feather.value, 10);
        if (blurPx > 0) rCtx.filter = "blur(" + blurPx + "px)";
        rCtx.drawImage(cutoutImg, 0, 0, w, h);
        rCtx.filter = "none";
        return resCanvas;
      } catch (err) {
        console.warn("Сбой авто-вырезки, оставляем оригинал:", err);
      }
    }

    rCtx.drawImage(img, 0, 0, w, h);
    return resCanvas;
  }

  async function processPortrait(src, isUrl) {
    try {
      setStatus("loading", "Загрузка фото...");
      originalImg = await loadImageAnyWay(src, isUrl);
      cutoutCanvas = await buildCutout(originalImg);
      placeholder.style.display = "none";
      canvas.style.display = "block";
      render();
      setStatus("ready", removeBackgroundFn ? "Фон удалён, портрет готов" : "Фото загружено (отрегулируйте масштаб)");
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
    if (originalImg) {
      cutoutCanvas = await buildCutout(originalImg);
      render();
      setStatus("ready", "Готово");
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
      customBgImg = await loadImageAnyWay(url, true);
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
      customBgImg = await loadImageAnyWay(ev.target.result, false);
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
    if (!originalImg) return;
    cutoutCanvas = await buildCutout(originalImg);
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

  initAI();
})();