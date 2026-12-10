# Vibe Editor Studio (`duclee13/vibe-editor`)

Ứng dụng web chỉnh sửa video âm nhạc & lyric kiểu **CapCut Desktop/Web** với kiến trúc mở theo từng template (hoàn thiện đầy đủ template đầu tiên **Spotify Rainy Lyrics**), deploy giao diện trên **Vercel** (`Root Directory: web`) và kết nối **GitHub Actions VM (`ubuntu-latest`)** để xuất video thành phẩm chất lượng **4K 60fps (mặc định)**, hỗ trợ tối đa **4K 120fps**.

---

## 1. Kiến Trúc Hệ Thống & Cấu Trúc 5 Lớp (Layer Stack)

```text
vibe-editor/
├── shared/
│   ├── schema.ts           # Schema ProjectConfig thống nhất giữa Web & Renderer
│   ├── easing.ts           # Bộ giải Newton-Raphson + Bisection cho cubic-bezier(0.16, 1, 0.3, 1)
│   └── overlay-engine.ts   # Engine toán học dùng chung 100% (Fixed-Slot Lyrics, 3-Pass Glow, Star, Rain)
├── web/                    # Next.js 14 (App Router) + TypeScript + Tailwind CSS + Lucide Icons
│   └── src/
│       ├── app/api/github/ # Route trigger & status kết nối GitHub Releases + Actions VM
│       ├── components/     # Studio CapCut 4 bước, Timeline 4 track, LyricTapSyncModal, ExportModal
│       └── lib/            # Real-time 5-Layer Canvas Preview & WebAudio Waveform Decoder
├── renderer/               # Engine Render 4K 60-120fps lai FFmpeg + @napi-rs/canvas (Google Skia C++)
│   └── src/
│       ├── easing.ts
│       ├── overlay-renderer.ts
│       ├── ffmpeg-pipeline.ts
│       ├── fetch-fonts.ts
│       ├── smoke-test.ts
│       └── index.ts
└── .github/workflows/
    └── render-4k.yml       # Pipeline render 4K tự động trên GitHub Actions VM (ubuntu-latest)
```

### Đặc tả 5 lớp hình ảnh (đồng nhất 100% giữa Browser Canvas & Bản Xuất 4K)

1. **Lớp 1 — Base Video 01:** Cắt thời lượng, tốc độ, crop theo tỉ lệ đầu ra (mặc định **`780:576`** ≈ 5 dòng bài hát Spotify; hỗ trợ `4:3`, `16:9`, `9:16`, `1:1`, `custom`). Tự động giữ khung hình cuối (`tpad=stop_mode=clone`) nếu Video 01 ngắn hơn BGM.
2. **Lớp 2 — Selective Gaussian Blur + Khung `6.58:1` Video 02:** Từ mốc `activateAt`, nền Video 01 chuyển mờ mượt (`gblur` + `dimOpacity`) đồng thời khoét sắc nét cửa sổ **`6.58:1`** rộng 100% khung hình, ghép thanh bài hát đang phát màu `#1DB954` + sóng nhạc từ **Video 02** (có bù vi sai `±X / ±Y px` và loop vô tận).
3. **Lớp 3 — Cụm Header, Ngôi Sao Xoay & Tia Sáng Chéo Intro:** Tên bài hát `ALL CAPS` (`Montserrat ExtraBold`), nghệ sĩ `– TÊN NGHỆ SĨ –` (`Montserrat SemiBold`), ngôi sao 5 cánh `★` xoay liên tục (`50°/s`), cùng vệt sáng chéo `Light Slash` trước khi bung mờ.
4. **Lớp 4 — Fixed-Slot 2-Line Kinetic Lyrics:** Đo trước chiều rộng cả dòng hoàn chỉnh để khóa cứng tọa độ `X` cho từng từ (các từ trước **đứng yên tuyệt đối** khi từ sau hiện lên), trượt vào theo `cubic-bezier(0.16, 1, 0.3, 1)`, 4 chế độ màu + 6 preset cảm xúc + Hex tự do, phát sáng **3-Pass Ambient Outer Glow**.
5. **Lớp 5 — Phủ Giọt Mưa Trên Kính (Deterministic Raindrops):** PRNG cố định seed (`Mulberry32`) vẽ giọt nước đọng, giọt trượt chậm và vệt mưa chảy dọc có điểm phản chiếu sáng đè lên cả nền lẫn chữ.

---

## 2. Hướng Dẫn Tạo Repo `duclee13/vibe-editor` & Đẩy Code Lên GitHub

### Bước 2.1. Tạo repository và push mã nguồn

```bash
# Tại thư mục gốc vibe-editor/
git init -b main
git remote add origin https://github.com/duclee13/vibe-editor.git
git add .
git commit -m "feat: initial Vibe Editor 4K studio & FFmpeg+Skia hybrid renderer"
git push -u origin main
```

### Bước 2.2. Bật quyền ghi cho GitHub Actions Workflow

1. Truy cập `https://github.com/duclee13/vibe-editor/settings/actions`.
2. Kéo xuống mục **Workflow permissions**.
3. Chọn **Read and write permissions** → bấm **Save** (để VM tải được file từ Release và đính kèm file `.mp4` 4K thành phẩm ngược lại vào Release & Artifact).

---

## 3. Hướng Dẫn Cấu Hình & Deploy Lên Vercel

1. Mở [Vercel Dashboard](https://vercel.com/new) → **Import Git Repository** → chọn `duclee13/vibe-editor`.
2. Tại mục **Root Directory**, bấm **Edit** và chọn thư mục **`web`**.
3. Mở mục **Environment Variables** và thêm các biến môi trường sau:

| Tên biến | Giá trị chuẩn | Mô tả |
| :--- | :--- | :--- |
| `GITHUB_TOKEN` | `ghp_xxxxxxxxxxxx` | Fine-grained Token hoặc Classic PAT có quyền **`repo`** (Contents: Read & Write) và **`workflow`** (Actions: Read & Write). |
| `GITHUB_OWNER` | `duclee13` | Tên tài khoản / tổ chức sở hữu repository trên GitHub. |
| `GITHUB_REPO` | `vibe-editor` | Tên repository chứa workflow `.github/workflows/render-4k.yml`. |
| `GITHUB_WORKFLOW_ID` | `render-4k.yml` | *(Tùy chọn)* Tên file workflow, mặc định `render-4k.yml`. |
| `GITHUB_REF` | `main` | *(Tùy chọn)* Nhánh chạy workflow, mặc định `main`. |

4. Bấm **Deploy**. Sau ~1 phút, bạn có thể mở giao diện Studio trên trình duyệt ở bất kỳ đâu.

---

## 4. Hướng Dẫn Sử Dụng Luồng 4 Bước Chuẩn CapCut

1. **Bước 1 — BGM & Video 01 (`B1`):**
   - Nạp file **BGM** (`.mp3` / `.wav` / `.mp4`) trước, cắt đầu/cuối, chỉnh tốc độ, âm lượng và fade-in/out để chốt tổng thời lượng video.
   - Nạp **Video 01** (video quay màn hình cuộn danh sách Spotify tối), chọn tỉ lệ khung hình (mặc định **`780:576`**) và kéo khung Crop trực tiếp trên Player hoặc thanh trượt `X/Y/W/H`.
2. **Bước 2 — Định Vị Khung `6.58:1` (`B2`):**
   - Tua Playhead tới đúng khoảnh khắc danh sách Spotify dừng cuộn.
   - Kéo dọc ô cửa sổ sáng **`6.58:1`** trùng khít lên dòng bài hát sẽ phát, bấm **"Lấy mốc hiện tại"** để gán `activateAt`, chỉnh độ mờ `Blur` rồi bấm Lưu sang Bước 3.
3. **Bước 3 — Đối Chiếu 2 Ảnh & Xác Nhận Video 02 (`B3`):**
   - Nạp **Video 02** (quay màn hình bài hát đang phát chữ xanh `#1DB954` + 3 cột sóng Equalizer). Hệ thống tự động áp cùng thông số Crop từ Video 01 sang.
   - Quan sát 2 khung ảnh song song, dùng cụm nút vi chỉnh **`±1px` (`-X`, `+X`, `-Y`, `+Y`)** và thanh trượt `Mốc Video 02` cho tới khi không còn vết lệch, sau đó bấm **"Xác nhận 2 thanh nhạc đã khớp"**.
4. **Bước 4 — Tap-Sync Lyrics & Xuất 4K (`B4`):**
   - Mở **Tap-Sync Lyrics**, dán lời bài hát (2 dòng mỗi đoạn, cách nhau 1 dòng trống), chọn `Từng từ (word-by-word)` hoặc `Từng câu (line-by-line)`, phát nhạc và nhấn **`Space`** theo nhịp hát (`Backspace` để lùi 1 nhịp).
   - Tinh chỉnh màu sắc (4 chế độ + 6 preset cảm xúc + Hex), hướng trượt Vào, khoảng cách trượt, Glow 3-pass, Header `★`, Giọt mưa trên kính và Outro.
   - Bấm **Xuất 4K** ở góc phải trên cùng:
     - **Cách 1 (GitHub Release — tới 2GB/file):** Bấm *Tạo Release & Upload project.json* → mở trang Release kéo-thả 3 file gốc (`video01.mp4`, `video02.mp4`, `bgm.mp3`) → quay lại bấm *Kích hoạt Render 4K*.
     - **Cách 2 (3 Direct URLs — 1 chạm):** Dán 3 direct link (R2 / S3 / Drive direct) và bấm *Kích hoạt Render 4K 1-Chạm*.
   - Theo dõi tiến trình trực tiếp ngay trong cửa sổ Xuất 4K và bấm tải file `.mp4` 4K khi hoàn tất!

### Phím tắt nhanh trong Studio

- `Space`: Phát / Tạm dừng (hoặc gõ nhịp khi đang mở Tap-Sync)
- `←` / `→`: Lùi / Tiến 1 frame (`Shift + ←/→` nhảy 10 frames)
- `Ctrl + B` / `Cmd + B`: Tách đoạn Lyrics tại vị trí Playhead
- `Q` / `W`: Trim đầu / cuối đoạn đang chọn tới Playhead
- `Shift + Z`: Thu phóng vừa khít toàn bộ Timeline

---

## 5. Chạy Thử & Render 4K Cục Bộ (Local CLI)

```bash
# 1. Chạy giao diện Studio ở local (http://localhost:3000)
cd web
npm install
npm run dev

# 2. Kiểm tra TypeScript & chạy Smoke Test xuất thử video 4K 60fps thực tế
cd ../renderer
npm install
npm run typecheck
npm run smoke-test

# 3. Render 4K từ bộ file bất kỳ bằng CLI
npm run render -- \
  --project ./path/to/project.json \
  --video01 ./path/to/video01.mp4 \
  --video02 ./path/to/video02.mp4 \
  --bgm ./path/to/bgm.mp3 \
  --output ./output-4k.mp4
```
