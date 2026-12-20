'use client';

import React, { useState } from 'react';
import { ChevronRight, Contrast, Layers, Moon, RotateCcw, Sparkles, Star } from 'lucide-react';
import {
  DEFAULT_BLUR_RAMP_DURATION,
  DEFAULT_COLOR_GRADE,
  DEFAULT_END_FADE_OUT,
  DEFAULT_MUSIC_BAR_GLOW,
  DEFAULT_MUSIC_BAR_SHADOW,
  DEFAULT_STAR_ROTATION_SPEED,
  ProjectConfig,
  resolveBlurRampDuration,
  resolveColorGrade,
  resolveEndFadeOut,
  resolveMusicBarGlow,
  resolveMusicBarShadow,
} from '../../../shared/schema';
import AppleSlider from './ui/AppleSlider';
import AppleSwitch from './ui/AppleSwitch';

interface VideoPolishControlsProps {
  config: ProjectConfig;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
  /** When false (e.g. inside Video 01/02 track inspector), shows only Video Grade & Bar Shadow/Ramp */
  showEditorialAndFade?: boolean;
  defaultOpenHeader?: boolean;
  defaultOpenColorGrade?: boolean;
  defaultOpenBarShadow?: boolean;
  defaultOpenBarGlow?: boolean;
  defaultOpenFadeOut?: boolean;
}

const BACKLIT_GLOW_SWATCHES = [
  { hex: '#FFFFFF', label: 'Trắng tinh khiết (Mặc định)' },
  { hex: '#F4F8FF', label: 'Trắng lạnh neon' },
  { hex: '#FFF8EE', label: 'Trắng ngọc ấm' },
  { hex: '#E8F2FF', label: 'Trắng ánh băng' },
];

export default function VideoPolishControls({
  config,
  onUpdateConfig,
  showEditorialAndFade = true,
  defaultOpenHeader = false,
  defaultOpenColorGrade = false,
  defaultOpenBarShadow = false,
  defaultOpenBarGlow = false,
  defaultOpenFadeOut = false,
}: VideoPolishControlsProps) {
  const [openHeader, setOpenHeader] = useState(defaultOpenHeader);
  const [openColorGrade, setOpenColorGrade] = useState(defaultOpenColorGrade);
  const [openBarShadow, setOpenBarShadow] = useState(defaultOpenBarShadow);
  const [openBarGlow, setOpenBarGlow] = useState(defaultOpenBarGlow);
  const [openFadeOut, setOpenFadeOut] = useState(defaultOpenFadeOut);

  const colorGrade = resolveColorGrade(config.colorGrade);
  const barShadow = resolveMusicBarShadow(config.musicBarShadow);
  const barGlow = resolveMusicBarGlow(config.musicBarGlow);
  const blurRamp = resolveBlurRampDuration(config.activeBar, config.blurRampDuration);
  const fadeOut = resolveEndFadeOut(config.fadeOut);

  const subtitleTrimmed = (config.header.subtitle ?? '')
    .replace(/^[\[\]『』「」\s]+|[\[\]『』「」\s]+$/g, '')
    .trim();
  const isThreeLineHeader = subtitleTrimmed.length > 0;
  const flankingDashes = config.header.flankingDashes !== false;
  const autoHeaderYNorm = isThreeLineHeader ? 0.442 : 0.452;

  return (
    <div className="space-y-1.5">
      {/* 1. Editorial 2-Line / 3-Line Header + Slow Rotating Star */}
      {showEditorialAndFade && (
        <div className="rounded-[12px] bg-[#16161A] border border-white/[0.08] shadow-apple-card overflow-hidden">
          <div className="h-9 px-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setOpenHeader((v) => !v)}
              className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left group"
            >
              <ChevronRight
                strokeWidth={1.75}
                className={`w-3.5 h-3.5 text-white/40 group-hover:text-white/75 shrink-0 transition-transform duration-200 ${
                  openHeader ? 'rotate-90 text-white/75' : ''
                }`}
              />
              <Star className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" strokeWidth={1.75} />
              <span className="text-[12px] font-medium tracking-[-0.01em] text-white/90 group-hover:text-white truncate">
                Tiêu đề & Ngôi sao
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.48)]">
                {config.header.enabled
                  ? isThreeLineHeader
                    ? '3 dòng · 『remix』'
                    : '2 dòng'
                  : 'Tắt'}
              </span>
              <AppleSwitch
                checked={config.header.enabled}
                onChange={(next) => {
                  onUpdateConfig((prev) => ({
                    ...prev,
                    header: { ...prev.header, enabled: next },
                  }));
                  if (next && !openHeader) {
                    setOpenHeader(true);
                  }
                }}
                title="Bật/tắt cụm Tiêu đề 2–3 dòng & Ngôi sao xoay chậm kèm hiệu ứng Ghost Fade-In"
              />
            </div>
          </div>

          {openHeader && (
            <div
              className={`px-3 pb-3 pt-2 border-t border-white/[0.06] bg-black/[0.16] space-y-2.5 ${
                config.header.enabled ? '' : 'opacity-45 pointer-events-none'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-white/55">Tiêu đề chính</label>
                  <span className="text-[10px] font-mono text-white/35">UPPERCASE</span>
                </div>
                <input
                  type="text"
                  value={config.header.songTitle}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: { ...prev.header, songTitle: e.target.value },
                    }))
                  }
                  placeholder="VD: THÀNH ĐÔ"
                  className="w-full h-7.5 px-2.5 py-1 text-xs apple-input"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-white/55">
                    Phụ đề Remix/Mashup{' '}
                    <span className="text-white/35">(trống = 2 dòng)</span>
                  </label>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-[0.5px] rounded ${
                      isThreeLineHeader
                        ? 'bg-[#0A84FF]/15 text-[#0A84FF]'
                        : 'bg-white/[0.05] text-white/40'
                    }`}
                  >
                    {isThreeLineHeader ? '3 dòng' : '2 dòng'}
                  </span>
                </div>
                <input
                  type="text"
                  value={config.header.subtitle ?? ''}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: { ...prev.header, subtitle: e.target.value },
                    }))
                  }
                  placeholder="VD: duyviet x hanhan remix"
                  className="w-full h-7.5 px-2.5 py-1 text-xs apple-input"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] text-white/55">Credit / Kênh</label>
                  <AppleSwitch
                    label="Gạch —  —"
                    color="blue"
                    checked={flankingDashes}
                    onChange={(next) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, flankingDashes: next },
                      }))
                    }
                    title="Bọc dòng Credit bằng dấu gạch dài hai bên (VD: —  GURBANE  —)"
                  />
                </div>
                <input
                  type="text"
                  value={config.header.artistName}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: { ...prev.header, artistName: e.target.value },
                    }))
                  }
                  placeholder="VD: GURBANE"
                  className="w-full h-7.5 px-2.5 py-1 text-xs apple-input"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-white/55">Ngôi sao 5 cánh ★</span>
                  <AppleSwitch
                    label="Hiện ★"
                    color="blue"
                    checked={config.header.showStar}
                    onChange={(next) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, showStar: next },
                      }))
                    }
                    title="Hiện/ẩn ngôi sao 5 cánh xoay bên dưới cụm tiêu đề"
                  />
                </div>

                <AppleSlider
                  label="Tốc độ xoay ★"
                  disabled={!config.header.showStar}
                  min={-120}
                  max={120}
                  step={2}
                  defaultValue={DEFAULT_STAR_ROTATION_SPEED}
                  value={config.header.starRotationSpeed}
                  formatValue={(v) =>
                    v < 0
                      ? `↺ ${Math.abs(Math.round(v))}°/s`
                      : v > 0
                        ? `↻ ${Math.round(v)}°/s`
                        : '0°/s'
                  }
                  onChange={(spd) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: {
                        ...prev.header,
                        starRotationSpeed: Math.round(spd),
                      },
                    }))
                  }
                />
              </div>

              <div className="space-y-1">
                <AppleSlider
                  label="Vị trí dọc Y"
                  min={0.38}
                  max={0.68}
                  step={0.005}
                  defaultValue={autoHeaderYNorm}
                  value={config.header.yNormalized ?? autoHeaderYNorm}
                  formatValue={(v) =>
                    config.header.yNormalized === null
                      ? `Tự động (${Math.round(v * 100)}%)`
                      : `${Math.round(v * 100)}%`
                  }
                  onChange={(yVal) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      header: {
                        ...prev.header,
                        yNormalized: Number(yVal.toFixed(3)),
                      },
                    }))
                  }
                />
                {config.header.yNormalized !== null && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: { ...prev.header, yNormalized: null },
                        }))
                      }
                      className="text-[10.5px] text-[#0A84FF] hover:underline"
                    >
                      Đặt về vị trí tự động (Hàng 3–4)
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. High-Contrast Deep-Black Video Color Grade */}
      <div className="rounded-xl bg-[#16161A] border border-white/[0.07] overflow-hidden">
        <div className="h-9 px-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpenColorGrade((v) => !v)}
            className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left group"
          >
            <ChevronRight
              className={`w-3.5 h-3.5 text-white/40 group-hover:text-white/75 shrink-0 transition-transform duration-150 ${
                openColorGrade ? 'rotate-90 text-white/75' : ''
              }`}
            />
            <Contrast className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />
            <span className="text-[12px] font-medium text-white/90 group-hover:text-white truncate">
              Màu & Độ tương phản
            </span>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[10.5px] font-mono tabular-nums text-white/45">
              {colorGrade.enabled
                ? `${colorGrade.contrast.toFixed(2)}× · ${
                    colorGrade.brightness > 0 ? '+' : ''
                  }${colorGrade.brightness.toFixed(2)}`
                : 'Tắt'}
            </span>
            <AppleSwitch
              checked={colorGrade.enabled}
              onChange={(next) => {
                onUpdateConfig((prev) => ({
                  ...prev,
                  colorGrade: {
                    ...resolveColorGrade(prev.colorGrade),
                    enabled: next,
                  },
                }));
                if (next && !openColorGrade) {
                  setOpenColorGrade(true);
                }
              }}
              title="Bật/tắt chỉnh màu tương phản cao & nền đen sâu (Video 01 & Video 02)"
            />
          </div>
        </div>

        {openColorGrade && (
          <div
            className={`px-3 pb-3 pt-2 border-t border-white/[0.06] bg-black/[0.16] space-y-2.5 ${
              colorGrade.enabled ? '' : 'opacity-45 pointer-events-none'
            }`}
          >
            <AppleSlider
              label="Độ tương phản"
              min={0.8}
              max={1.8}
              step={0.02}
              defaultValue={DEFAULT_COLOR_GRADE.contrast}
              value={colorGrade.contrast}
              formatValue={(v) => `${v.toFixed(2)}×`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  colorGrade: {
                    ...resolveColorGrade(prev.colorGrade),
                    contrast: Number(val.toFixed(2)),
                  },
                }))
              }
            />

            <AppleSlider
              label="Độ sáng (Nền đen)"
              min={-0.3}
              max={0.2}
              step={0.01}
              defaultValue={DEFAULT_COLOR_GRADE.brightness}
              value={colorGrade.brightness}
              formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  colorGrade: {
                    ...resolveColorGrade(prev.colorGrade),
                    brightness: Number(val.toFixed(2)),
                  },
                }))
              }
            />

            <AppleSlider
              label="Độ bão hòa"
              min={0.5}
              max={1.8}
              step={0.02}
              defaultValue={DEFAULT_COLOR_GRADE.saturation}
              value={colorGrade.saturation}
              formatValue={(v) => `${v.toFixed(2)}×`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  colorGrade: {
                    ...resolveColorGrade(prev.colorGrade),
                    saturation: Number(val.toFixed(2)),
                  },
                }))
              }
            />

            <div className="pt-0.5 flex justify-end">
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    colorGrade: { ...DEFAULT_COLOR_GRADE },
                  }))
                }
                className="h-6 px-2.5 rounded-md bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.07] text-[11px] font-medium text-white/75 hover:text-white inline-flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Đặt lại</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3. Elevated Row 2 Music Bar Outer Shadow + 1s Progressive Blur Ramp */}
      <div className="rounded-xl bg-[#16161A] border border-white/[0.07] overflow-hidden">
        <div className="h-9 px-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpenBarShadow((v) => !v)}
            className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left group"
          >
            <ChevronRight
              className={`w-3.5 h-3.5 text-white/40 group-hover:text-white/75 shrink-0 transition-transform duration-150 ${
                openBarShadow ? 'rotate-90 text-white/75' : ''
              }`}
            />
            <Layers className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
            <span className="text-[12px] font-medium text-white/90 group-hover:text-white truncate">
              Bóng nổi thanh nhạc
            </span>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[10.5px] font-mono tabular-nums text-white/45">
              {barShadow.enabled
                ? `${Math.round(barShadow.opacity * 100)}% · ${blurRamp.toFixed(2)}s`
                : `Tắt · ${blurRamp.toFixed(2)}s`}
            </span>
            <AppleSwitch
              checked={barShadow.enabled}
              onChange={(next) => {
                onUpdateConfig((prev) => ({
                  ...prev,
                  musicBarShadow: {
                    ...resolveMusicBarShadow(prev.musicBarShadow),
                    enabled: next,
                  },
                }));
                if (next && !openBarShadow) {
                  setOpenBarShadow(true);
                }
              }}
              title="Bật/tắt bóng đổ mềm tỏa ra từ cạnh trên & dưới của thanh nhạc Hàng 2/5"
            />
          </div>
        </div>

        {openBarShadow && (
          <div className="px-3 pb-3 pt-2 border-t border-white/[0.06] bg-black/[0.16] space-y-2.5">
            <AppleSlider
              label="Chuyển mờ nền (Blur Ramp)"
              accentColor="blue"
              min={0}
              max={2.5}
              step={0.05}
              defaultValue={DEFAULT_BLUR_RAMP_DURATION}
              value={blurRamp}
              formatValue={(v) => `${v.toFixed(2)}s`}
              onChange={(val) => {
                const nextRamp = Number(val.toFixed(2));
                onUpdateConfig((prev) => ({
                  ...prev,
                  blurRampDuration: nextRamp,
                  video02: {
                    ...prev.video02,
                    fadeIn: nextRamp,
                  },
                  activeBar: {
                    ...prev.activeBar,
                    blurRampDuration: nextRamp,
                    blurTransitionDuration: nextRamp,
                    fadeInDuration: nextRamp,
                  },
                }));
              }}
            />

            <div
              className={`space-y-2.5 pt-1 border-t border-white/[0.05] ${
                barShadow.enabled ? '' : 'opacity-45 pointer-events-none'
              }`}
            >
              <AppleSlider
                label="Độ đậm bóng"
                accentColor="green"
                min={0}
                max={1}
                step={0.02}
                defaultValue={DEFAULT_MUSIC_BAR_SHADOW.opacity}
                value={barShadow.opacity}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(val) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    musicBarShadow: {
                      ...resolveMusicBarShadow(prev.musicBarShadow),
                      opacity: Number(val.toFixed(2)),
                    },
                  }))
                }
              />

              <AppleSlider
                label="Độ tỏa bóng"
                accentColor="green"
                min={0}
                max={120}
                step={1}
                defaultValue={DEFAULT_MUSIC_BAR_SHADOW.spread}
                value={barShadow.spread}
                formatValue={(v) => `${Math.round(v)}px`}
                onChange={(val) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    musicBarShadow: {
                      ...resolveMusicBarShadow(prev.musicBarShadow),
                      spread: Math.round(val),
                    },
                  }))
                }
              />
            </div>

            <div className="pt-0.5 flex justify-end">
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    blurRampDuration: DEFAULT_BLUR_RAMP_DURATION,
                    video02: {
                      ...prev.video02,
                      fadeIn: DEFAULT_BLUR_RAMP_DURATION,
                    },
                    activeBar: {
                      ...prev.activeBar,
                      blurRampDuration: DEFAULT_BLUR_RAMP_DURATION,
                      blurTransitionDuration: DEFAULT_BLUR_RAMP_DURATION,
                      fadeInDuration: DEFAULT_BLUR_RAMP_DURATION,
                    },
                    musicBarShadow: { ...DEFAULT_MUSIC_BAR_SHADOW },
                  }))
                }
                className="h-6 px-2.5 rounded-md bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.07] text-[11px] font-medium text-white/75 hover:text-white inline-flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Đặt lại</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3B. Subtle Backlit Top & Bottom Soft Rim Glow on Row 2 Music Bar */}
      <div className="rounded-xl bg-[#16161A] border border-white/[0.07] overflow-hidden">
        <div className="h-9 px-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpenBarGlow((v) => !v)}
            className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left group"
          >
            <ChevronRight
              className={`w-3.5 h-3.5 text-white/40 group-hover:text-white/75 shrink-0 transition-transform duration-150 ${
                openBarGlow ? 'rotate-90 text-white/75' : ''
              }`}
            />
            <Sparkles
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: barGlow.color }}
            />
            <span className="text-[12px] font-medium text-white/90 group-hover:text-white truncate">
              Vầng sáng thanh nhạc
            </span>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
              style={{ backgroundColor: barGlow.color }}
            />
            <span className="text-[10.5px] font-mono tabular-nums text-white/45">
              {barGlow.enabled
                ? `${Math.round(barGlow.intensity)} · ${Math.round(barGlow.spread)}px`
                : 'Tắt'}
            </span>
            <AppleSwitch
              checked={barGlow.enabled}
              onChange={(next) => {
                onUpdateConfig((prev) => ({
                  ...prev,
                  musicBarGlow: {
                    ...resolveMusicBarGlow(prev.musicBarGlow),
                    enabled: next,
                  },
                }));
                if (next && !openBarGlow) {
                  setOpenBarGlow(true);
                }
              }}
              title="Bật/tắt vầng sáng nền dịu (Backlit Rim Glow) tỏa ra từ mép trên & dưới thanh nhạc Hàng 2/5"
            />
          </div>
        </div>

        {openBarGlow && (
          <div
            className={`px-3 pb-3 pt-2 border-t border-white/[0.06] bg-black/[0.16] space-y-2.5 ${
              barGlow.enabled ? '' : 'opacity-45 pointer-events-none'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-white/55">Màu vầng sáng</span>
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-1 mr-0.5">
                  {BACKLIT_GLOW_SWATCHES.map((sw) => {
                    const active = barGlow.color.toUpperCase() === sw.hex;
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        title={sw.label}
                        onClick={() =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            musicBarGlow: {
                              ...resolveMusicBarGlow(prev.musicBarGlow),
                              color: sw.hex,
                            },
                          }))
                        }
                        className={`w-4 h-4 rounded-full border transition-transform ${
                          active
                            ? 'border-white scale-110 ring-1 ring-[#0A84FF]'
                            : 'border-white/25 hover:scale-105'
                        }`}
                        style={{ backgroundColor: sw.hex }}
                      />
                    );
                  })}
                </div>
                <label
                  title="Chọn màu vầng sáng tùy ý"
                  className="relative w-6 h-6 rounded-md border border-white/20 overflow-hidden cursor-pointer shrink-0"
                  style={{ backgroundColor: barGlow.color }}
                >
                  <input
                    type="color"
                    value={barGlow.color}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        musicBarGlow: {
                          ...resolveMusicBarGlow(prev.musicBarGlow),
                          color: e.target.value.toUpperCase(),
                        },
                      }))
                    }
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
              </div>
            </div>

            <AppleSlider
              label="Cường độ"
              accentColor="green"
              min={0}
              max={100}
              step={1}
              defaultValue={DEFAULT_MUSIC_BAR_GLOW.intensity}
              value={barGlow.intensity}
              formatValue={(v) => `${Math.round(v)}`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  musicBarGlow: {
                    ...resolveMusicBarGlow(prev.musicBarGlow),
                    intensity: Math.round(val),
                  },
                }))
              }
            />

            <AppleSlider
              label="Độ tỏa"
              accentColor="green"
              min={8}
              max={100}
              step={1}
              defaultValue={DEFAULT_MUSIC_BAR_GLOW.spread}
              value={barGlow.spread}
              formatValue={(v) => `${Math.round(v)}px`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  musicBarGlow: {
                    ...resolveMusicBarGlow(prev.musicBarGlow),
                    spread: Math.round(val),
                  },
                }))
              }
            />

            <div className="pt-0.5 flex justify-end">
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    musicBarGlow: { ...DEFAULT_MUSIC_BAR_GLOW },
                  }))
                }
                className="h-6 px-2.5 rounded-md bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.07] text-[11px] font-medium text-white/75 hover:text-white inline-flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Đặt lại</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 4. Master Cinematic End Fade-Out (Video -> Black + Audio -> 0) */}
      {showEditorialAndFade && (
        <div className="rounded-[12px] bg-[#16161A] border border-white/[0.08] shadow-apple-card overflow-hidden">
          <div className="h-9 px-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setOpenFadeOut((v) => !v)}
              className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left group"
            >
              <ChevronRight
                strokeWidth={1.75}
                className={`w-3.5 h-3.5 text-white/40 group-hover:text-white/75 shrink-0 transition-transform duration-200 ${
                  openFadeOut ? 'rotate-90 text-white/75' : ''
                }`}
              />
              <Moon className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" strokeWidth={1.75} />
              <span className="text-[12px] font-medium tracking-[-0.01em] text-white/90 group-hover:text-white truncate">
                Kết thúc (Fade Out)
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.48)]">
                {fadeOut.enabled ? `${fadeOut.duration.toFixed(1)}s` : 'Tắt'}
              </span>
              <AppleSwitch
                checked={fadeOut.enabled}
                onChange={(next) => {
                  onUpdateConfig((prev) => ({
                    ...prev,
                    fadeOut: {
                      ...resolveEndFadeOut(prev.fadeOut),
                      enabled: next,
                    },
                  }));
                  if (next && !openFadeOut) {
                    setOpenFadeOut(true);
                  }
                }}
                title="Bật/tắt hiệu ứng tối dần khung hình và nhỏ dần âm thanh ở cuối video"
              />
            </div>
          </div>

          {openFadeOut && (
            <div
              className={`px-3 pb-3 pt-2 border-t border-white/[0.06] bg-black/[0.16] space-y-2.5 ${
                fadeOut.enabled ? '' : 'opacity-45 pointer-events-none'
              }`}
            >
              <AppleSlider
                label="Fade hình (Về đen +0.1s)"
                min={0.1}
                max={5.0}
                step={0.1}
                defaultValue={DEFAULT_END_FADE_OUT.duration}
                value={fadeOut.duration}
                formatValue={(v) => `${v.toFixed(1)}s`}
                onChange={(dur) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    fadeOut: {
                      ...resolveEndFadeOut(prev.fadeOut),
                      duration: Number(dur.toFixed(2)),
                    },
                  }))
                }
              />

              <AppleSlider
                label="Fade nhạc (BGM)"
                min={0.1}
                max={5.0}
                step={0.1}
                defaultValue={DEFAULT_END_FADE_OUT.audioDuration}
                value={fadeOut.audioDuration}
                formatValue={(v) => `${v.toFixed(1)}s`}
                onChange={(dur) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    fadeOut: {
                      ...resolveEndFadeOut(prev.fadeOut),
                      audioDuration: Number(dur.toFixed(2)),
                    },
                  }))
                }
              />

              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <div className="rounded-lg bg-white/[0.035] border border-white/[0.06] px-2.5 py-1.5 flex items-center justify-between">
                  <span className="text-[11.5px] text-white/80">Hình</span>
                  <AppleSwitch
                    color="blue"
                    checked={fadeOut.fadeVideo}
                    onChange={(next) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        fadeOut: {
                          ...resolveEndFadeOut(prev.fadeOut),
                          fadeVideo: next,
                        },
                      }))
                    }
                    title="Làm tối dần toàn bộ khung hình (nền, thanh nhạc, tiêu đề, chữ) về màu đen"
                  />
                </div>

                <div className="rounded-lg bg-white/[0.035] border border-white/[0.06] px-2.5 py-1.5 flex items-center justify-between">
                  <span className="text-[11.5px] text-white/80">Nhạc</span>
                  <AppleSwitch
                    color="blue"
                    checked={fadeOut.fadeAudio}
                    onChange={(next) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        fadeOut: {
                          ...resolveEndFadeOut(prev.fadeOut),
                          fadeAudio: next,
                        },
                      }))
                    }
                    title="Giảm dần âm lượng nhạc nền về 0 ở cuối video"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
