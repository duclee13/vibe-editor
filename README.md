# Vibe Editor Studio (`duclee13/vibe-editor`)

Ứng dụng web chỉnh sửa video âm nhạc & lyric kiểu **CapCut Desktop/Web** với kiến trúc đa dự án (Multi-Project), **Multi-Lane Depth Timeline**, **Luminous Auto-Glow** đồng nhất 100% giữa Browser Canvas và **Google Skia C++ 4K**, deploy trên **Vercel** (`Root Directory: web`) và xuất video **4K 60fps–120fps** chạy nền qua **GitHub Actions VM (`ubuntu-latest`)**.

---

## 1. Kiến Trúc Hệ Thống & Các Điểm Nổi Bật

```text
vibe-editor/
├── shared/
│   ├── schema.ts           # Schema ProjectConfig (Multi-Lane Depth, Dynamic +30s Timeline, Auto-Glow)
│   ├── easing.ts           # Bộ giải Newton-Raphson + Bisection cho cubic-bezier(0.16, 1, 0.3, 1)
│   ├── timeline-utils.ts   # Xử lý va chạm Auto-Lane, Persistent Lanes & Magnetic Snapping 10px
│   └── overlay-engine.ts   # Engine đồ họa dùng chung 100% (Multi-Lane Z-Order, Luminous Auto-Glow)
├── web/                    # Next.js 14 (App Router) + TypeScript + Tailwind CSS + Lucide Icons
│   └── src/
│       ├── app/api/github/ # trigger, status & download proxy tải trực tiếp MP4 4K
│       ├── components/     # B1-B4 Focused Workspaces, Multi-Lane Timeline, Background Export Widget
│       └── lib/            # Canvas Preview, Multi-Project Storage & WebAudio Waveform Decoder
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

### Đặc tả thị giác & Timeline Engine thế hệ mới

- **Multi-Lane Depth & Visual Z-Order:** Mỗi đoạn lời thuộc một tầng `laneIndex` tường minh (`Lane 1` trên cùng vẽ đè lên các lane bên dưới). Khi kéo thả, dán (`Ctrl+V`) hoặc nhân bản (`Ctrl+D`) gây trùng thời gian, hệ thống tự đẩy xuống tầng trống/tầng mới với chuyển động mượt `cubic-bezier(0.22, 1, 0.36, 1)` và giữ ổn định các lane (không tự xóa lane khi xóa clip).
- **Chống kéo nhầm (Accidental-Drag Protection):** Click trái nhanh chỉ chọn đối tượng; để kéo cần **nhấn giữ chuột trái/chạm `0.3s` (`300ms`)** hoặc **kéo bằng chuột phải** (giảm `opacity: 0.55` khi đang kéo).
- **Hút Nam Châm (Magnetic Snapping `10px`) + Chuột Phải Tự Do:** Tự bắt dính Playhead và cạnh clip vào các mốc đầu/cuối kèm vạch dẫn sáng; **giữ chuột phải** khi kéo để tạm tắt bắt dính, tinh chỉnh từng sub-frame.
- **Luminous Auto-Glow 4-Pass:** Hào quang phát sáng ấm điện ảnh tự động tính theo màu chữ/màu nhấn (hoặc chọn màu tùy chỉnh), sắc nét tuyệt đối cho dấu tiếng Việt & tiếng Anh ở cả Preview lẫn 4K Skia.
- **Xuất 4K Chạy Nền & Quản Lý Đa Dự Án:** Đóng hộp thoại xuất ngay khi bấm chạy, theo dõi nhiều tiến trình xuất song song ở **thẻ góc phải dưới màn hình** (có nút **Tải MP4** trực tiếp về máy) trong khi vẫn tự do tạo hoặc chuyển sang dự án khác.

---

## 2. Cấu Hình & Deploy Lên Vercel

1. Mở [Vercel Dashboard](https://vercel.com/new) → **Import Git Repository** → chọn `duclee13/vibe-editor`.
2. Tại mục **Root Directory**, chọn **`web`**.
3. Thêm các biến môi trường trong **Environment Variables**:

| Tên biến | Giá trị chuẩn | Mô tả |
| :--- | :--- | :--- |
| `GITHUB_TOKEN` | `ghp_xxxxxxxxxxxx` | Token có quyền **`repo`** (Contents: Read & Write) và **`workflow`** (Actions: Read & Write). |
| `GITHUB_OWNER` | `duclee13` | Tài khoản sở hữu repository trên GitHub. |
| `GITHUB_REPO` | `vibe-editor` | Tên repository chứa `.github/workflows/render-4k.yml`. |
| `GITHUB_WORKFLOW_ID` | `render-4k.yml` | *(Tùy chọn)* Mặc định `render-4k.yml`. |
| `GITHUB_REF` | `main` | *(Tùy chọn)* Nhánh chạy workflow, mặc định `main`. |

4. Trong GitHub Repo → `Settings` → `Actions` → `General` → **Workflow permissions**, chọn **Read and write permissions**.

---

## 3. Luồng 4 Chế Độ Chuyên Biệt (`B1 → B4`) & Phím Tắt

1. **`B1 · BGM & Video 01`:** Nạp BGM & Video 01, chỉnh tốc độ nhạc (`atempo`), âm lượng, trim và độ mờ nền trên khung hình sạch không vướng lớp chữ.
2. **`B2 · Khung 6.58 & Theme`:** Chọn tỉ lệ khung hình (`780:576`, `16:9`, `9:16`...), bảng màu nhấn chủ đạo, kéo dải sáng **`6.58:1`** và căn cụm tiêu đề + ngôi sao xoay `★`.
3. **`B3 · Video 02 (Cắt & Căn)`:** Nạp Video 02, kéo trực tiếp trên **Ảnh 2** hoặc bấm vi chỉnh `±1px` (`±X / ±Y`) để khớp tuyệt đối thanh nhạc đang phát `#1DB954`.
4. **`B4 · Lyrics & Timing`:** Tự động thu gọn các track media để tối đa hóa không gian **Multi-Lane Lyrics Timeline**, gõ nhịp **Tap-Sync**, chỉnh từ/câu và **Luminous Auto-Glow**. *(Có thể bật nút **Tất cả** trên TopBar bất cứ lúc nào để mở toàn bộ bảng điều khiển).*

### Phím tắt chuẩn Studio

- `Space`: Phát / Tạm dừng (hoặc gõ nhịp khi đang mở Tap-Sync)
- `←` / `→`: Lùi / Tiến 1 frame (`Shift + ←/→` nhảy 10 frames)
- `Ctrl/Cmd + C` · `Ctrl/Cmd + V`: Sao chép & Dán đoạn lời tại Playhead (tự né trùng lane & xử lý tràn cuối timeline)
- `Ctrl/Cmd + D`: Nhân bản đoạn lời thẳng hàng xuống tầng Depth Lane mới
- `Ctrl/Cmd + Z` · `Ctrl/Cmd + Shift + Z`: Hoàn tác / Làm lại mượt mà
- `Ctrl/Cmd + B`: Tách đoạn tại Playhead · `Q` / `W`: Trim đầu / cuối tới Playhead · `Shift + Z`: Fit toàn bộ Timeline

---

## 4. Kiểm Thử & Chạy Cục Bộ

```bash
# 1. Chạy Studio Web (http://localhost:3000)
npm --prefix web install
npm --prefix web run dev

# 2. Kiểm tra TypeScript & Smoke Test xuất 4K 60fps thực tế
npm --prefix renderer install
npm --prefix renderer run typecheck
npm --prefix renderer run smoke-test
```
