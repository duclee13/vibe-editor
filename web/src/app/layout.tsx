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
  title: 'Vibe Studio — Trình dựng Lyric Video & Spotify 4K 60–120fps',
  description:
    'Trình dựng video âm nhạc chuẩn Studio hỗ trợ khung 145:108, dải nhạc Hàng 2/5, Rich Character Auto-Glow, Tap-to-Sync từng từ và xuất 4K 60–120fps.',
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
      <body className="font-sans bg-studio-bg text-[#F4F4F6] antialiased">
        {children}
      </body>
    </html>
  );
}
