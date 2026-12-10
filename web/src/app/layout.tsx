import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Montserrat } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-inter',
  display: 'swap',
});

const montserrat = Montserrat({
  subsets: ['latin', 'vietnamese'],
  weight: ['500', '600', '700', '800', '900'],
  variable: '--font-montserrat',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Vibe Editor Studio — 4K 60-120fps Lyric Video & Spotify Rainy Cut',
  description:
    'Trình dựng video âm nhạc & lyric kiểu CapCut Studio hỗ trợ Spotify Rainy Lyrics, Tap-to-Sync từng từ, căn khung 6.58:1 và xuất 4K 60fps-120fps qua GitHub Actions VM.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${inter.variable} ${montserrat.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="font-sans bg-studio-bg text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
