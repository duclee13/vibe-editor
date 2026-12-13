'use client';

import React, { useState } from 'react';
import { ChevronRight, Contrast, Layers, RotateCcw } from 'lucide-react';
import {
  DEFAULT_COLOR_GRADE,
  DEFAULT_MUSIC_BAR_SHADOW,
  ProjectConfig,
  resolveColorGrade,
  resolveMusicBarShadow,
} from '../../../shared/schema';
import AppleSlider from './ui/AppleSlider';
import AppleSwitch from './ui/AppleSwitch';

interface VideoPolishControlsProps {
  config: ProjectConfig;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
  defaultOpenColorGrade?: boolean;
  defaultOpenBarShadow?: boolean;
}

export default function VideoPolishControls({
  config,
  onUpdateConfig,
  defaultOpenColorGrade = false,
  defaultOpenBarShadow = false,
}: VideoPolishControlsProps) {
  const [openColorGrade, setOpenColorGrade] = useState(defaultOpenColorGrade);
  const [openBarShadow, setOpenBarShadow] = useState(defaultOpenBarShadow);

  const colorGrade = resolveColorGrade(config.colorGrade);
  const barShadow = resolveMusicBarShadow(config.musicBarShadow);

  return (
    <div className="space-y-1.5">
      {/* 1. High-Contrast Deep-Black Video Color Grade */}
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

      {/* 2. Elevated Top & Bottom Soft Outer Shadow on Row 2 Music Bar */}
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
                ? `${Math.round(barShadow.opacity * 100)}% · ${Math.round(barShadow.spread)}px`
                : 'Tắt'}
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
          <div
            className={`px-3 pb-3 pt-2 border-t border-white/[0.06] bg-black/[0.16] space-y-2.5 ${
              barShadow.enabled ? '' : 'opacity-45 pointer-events-none'
            }`}
          >
            <AppleSlider
              label="Độ đậm"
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
              label="Độ tỏa"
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

            <div className="pt-0.5 flex justify-end">
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig((prev) => ({
                    ...prev,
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
    </div>
  );
}
