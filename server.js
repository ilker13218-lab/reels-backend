require("dotenv").config();

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegPath = require("ffmpeg-static");
const { createCanvas, loadImage } = require("canvas");

ffmpeg.setFfmpegPath(ffmpegPath);

const app = express();
app.use(cors());
app.use(express.json());

const OUTPUT_DIR = path.join(__dirname, "videos");
const UPLOAD_DIR = path.join(__dirname, "uploads");
const FRAME_DIR = path.join(__dirname, "frames");
const MUSIC_DIR = path.join(__dirname, "music");

[OUTPUT_DIR, UPLOAD_DIR, FRAME_DIR, MUSIC_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

app.use("/videos", express.static(OUTPUT_DIR));

const upload = multer({ dest: UPLOAD_DIR });

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN;

app.get("/", (req, res) => {
  res.send("Reels backend çalışıyor");
});

function cleanText(text, fallback = "") {
  return String(text || fallback)
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function generateImage(prompt, filePath) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/@cf/bytedance/stable-diffusion-xl-lightning`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt }),
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.log("Cloudflare hata:", errorText);
    throw new Error("Cloudflare AI görsel üretemedi");
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  fs.writeFileSync(filePath, buffer);
}

function wrapText(ctx, text, maxWidth) {
  const words = cleanText(text).split(" ");
  const lines = [];
  let line = "";

  words.forEach((word) => {
    const testLine = line ? `${line} ${word}` : word;
    if (ctx.measureText(testLine).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = testLine;
    }
  });

  if (line) lines.push(line);
  return lines.slice(0, 5);
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawCenteredText(ctx, text, y, fontSize, maxWidth) {
  ctx.font = `bold ${fontSize}px Arial`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const lines = wrapText(ctx, text, maxWidth);
  const lineHeight = fontSize * 1.25;
  const totalHeight = lines.length * lineHeight;
  const startY = y - totalHeight / 2 + lineHeight / 2;

  ctx.fillStyle = "rgba(0,0,0,0.50)";
  drawRoundedRect(ctx, 50, startY - lineHeight / 2 - 24, 620, totalHeight + 48, 24);
  ctx.fill();

  ctx.fillStyle = "white";
  lines.forEach((line, index) => {
    ctx.fillText(line, 360, startY + index * lineHeight);
  });
}

async function createFrame({
  imagePath,
  text,
  output,
  businessName,
  campaign,
  address,
}) {
  const canvas = createCanvas(720, 1280);
  const ctx = canvas.getContext("2d");

  const img = await loadImage(imagePath);
  const scale = Math.max(720 / img.width, 1280 / img.height);
  const width = img.width * scale;
  const height = img.height * scale;
  const x = (720 - width) / 2;
  const y = (1280 - height) / 2;

  ctx.drawImage(img, x, y, width, height);

  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(0, 0, 720, 1280);

  if (businessName) {
    ctx.font = "bold 34px Arial";
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.fillText(cleanText(businessName).slice(0, 32), 360, 90);
  }

  drawCenteredText(ctx, text, 620, 54, 600);

  if (campaign) {
    drawCenteredText(ctx, campaign, 1030, 34, 580);
  }

  if (address) {
    ctx.font = "24px Arial";
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.fillText(cleanText(address).slice(0, 60), 360, 1180);
  }

  fs.writeFileSync(output, canvas.toBuffer("image/png"));
}

function getMusicPath(musicName) {
  const safeName = cleanText(musicName || "energetic.mp3").replace(/[^a-zA-Z0-9_.-]/g, "");
  const musicPath = path.join(MUSIC_DIR, safeName);
  return fs.existsSync(musicPath) ? musicPath : null;
}

function createVideo(
  frames,
  output,
  {
    musicName = "energetic.mp3",
    sceneDuration = "3",
    transitionType = "fade",
  } = {}
) {
  return new Promise((resolve, reject) => {
    const command = ffmpeg();

    const duration = Number(sceneDuration) || 3;
    const transitionDuration = transitionType === "none" ? 0 : 0.6;

    frames.forEach((frame) => {
      command.input(frame).inputOptions(["-loop 1", `-t ${duration}`]);
    });

    const musicPath = getMusicPath(musicName);
    const hasMusic = Boolean(musicPath);

    if (hasMusic) {
      command.input(musicPath);
    }

    let filters = [];

    if (transitionType === "none") {
      const concatInputs = frames.map((_, i) => `[${i}:v]`).join("");
      filters.push(`${concatInputs}concat=n=${frames.length}:v=1:a=0,format=yuv420p[v]`);
    } else {
      const xfadeName =
        transitionType === "wipe" ? "wipeleft" :
        transitionType === "slide" ? "slideleft" :
        transitionType === "circle" ? "circleopen" :
        "fade";

      filters.push(`[0:v]scale=720:1280,format=yuv420p[v0]`);
      filters.push(`[1:v]scale=720:1280,format=yuv420p[v1]`);
      filters.push(`[2:v]scale=720:1280,format=yuv420p[v2]`);

      filters.push(
        `[v0][v1]xfade=transition=${xfadeName}:duration=${transitionDuration}:offset=${duration - transitionDuration}[x1]`
      );

      filters.push(
        `[x1][v2]xfade=transition=${xfadeName}:duration=${transitionDuration}:offset=${duration * 2 - transitionDuration * 2},format=yuv420p[v]`
      );
    }

    command.complexFilter(filters);

    if (hasMusic) {
      command.outputOptions([
        "-map [v]",
        `-map ${frames.length}:a`,
        "-c:v libx264",
        "-c:a aac",
        "-shortest",
        "-pix_fmt yuv420p",
        "-r 30",
        "-movflags +faststart",
        "-y",
      ]);
    } else {
      command.outputOptions([
        "-map [v]",
        "-c:v libx264",
        "-pix_fmt yuv420p",
        "-r 30",
        "-movflags +faststart",
        "-y",
      ]);
    }

    command
      .save(output)
      .on("end", resolve)
      .on("error", (err) => {
        console.log("FFmpeg hata:", err.message);
        reject(err);
      });
  });
}

app.post("/generate-ai-video", async (req, res) => {
  try {
    const {
      scene1,
      scene2,
      scene3,
      businessName,
      campaign,
      address,
      musicName,
      sceneDuration,
      transitionType,
    } = req.body;

    const scenes = [
      cleanText(scene1, "Fırsatı kaçırma!"),
      cleanText(scene2, "Bugüne özel kampanya!"),
      cleanText(scene3, "Hemen iletişime geç!"),
    ];

    const stamp = Date.now();

    const prompts = [
      `vertical 9:16 realistic advertisement image, modern business entrance, wide angle, no text, no letters, no watermark, ${businessName || ""}, ${campaign || ""}`,
      `vertical 9:16 realistic advertisement image, close-up product photography, commercial lighting, no text, no letters, no watermark, ${businessName || ""}, ${campaign || ""}`,
      `vertical 9:16 realistic advertisement image, happy customer lifestyle, warm final shot, no text, no letters, no watermark, ${businessName || ""}, ${campaign || ""}`,
    ];

    const images = [];

    for (let i = 0; i < 3; i++) {
      const imgPath = path.join(FRAME_DIR, `img_${stamp}_${i}.png`);
      await generateImage(prompts[i], imgPath);
      images.push(imgPath);
    }

    const frames = [];

    for (let i = 0; i < 3; i++) {
      const framePath = path.join(FRAME_DIR, `frame_${stamp}_${i}.png`);
      await createFrame({
        imagePath: images[i],
        text: scenes[i],
        output: framePath,
        businessName,
        campaign,
        address,
      });
      frames.push(framePath);
    }

    const videoPath = path.join(OUTPUT_DIR, `ai_video_${stamp}.mp4`);

    await createVideo(frames, videoPath, {
      musicName,
      sceneDuration,
      transitionType,
    });

    res.json({
      success: true,
      videoUrl: `http://localhost:3001/videos/ai_video_${stamp}.mp4`,
    });
  } catch (err) {
    console.log("AI video hata:", err);
    res.status(500).json({ error: "Video oluşturulamadı" });
  }
});

app.post("/generate-media-video", upload.array("media", 5), async (req, res) => {
  try {
    const files = req.files || [];

    if (!files.length) {
      return res.status(400).json({ error: "Medya seçilmedi" });
    }

    const {
      scene1,
      scene2,
      scene3,
      businessName,
      campaign,
      address,
      musicName,
      sceneDuration,
      transitionType,
    } = req.body;

    const scenes = [
      cleanText(scene1, "Fırsatı kaçırma!"),
      cleanText(scene2, "Bugüne özel kampanya!"),
      cleanText(scene3, "Hemen iletişime geç!"),
    ];

    const stamp = Date.now();
    const frames = [];

    for (let i = 0; i < Math.min(files.length, 3); i++) {
      const framePath = path.join(FRAME_DIR, `media_frame_${stamp}_${i}.png`);
      const sceneText =
        i === 0 ? scenes[0] : i === Math.min(files.length, 3) - 1 ? scenes[2] : scenes[1];

      await createFrame({
        imagePath: files[i].path,
        text: sceneText,
        output: framePath,
        businessName,
        campaign,
        address,
      });

      frames.push(framePath);
    }

    while (frames.length < 3) {
      frames.push(frames[frames.length - 1]);
    }

    const videoPath = path.join(OUTPUT_DIR, `media_video_${stamp}.mp4`);

    await createVideo(frames, videoPath, {
      musicName,
      sceneDuration,
      transitionType,
    });

    res.json({
      success: true,
      videoUrl: `http://localhost:3001/videos/media_video_${stamp}.mp4`,
    });
  } catch (err) {
    console.log("Medya video hata:", err);
    res.status(500).json({ error: "Medya video oluşturulamadı" });
  }
});

app.listen(3001, () => {
  console.log("Backend çalışıyor: http://localhost:3001");
});