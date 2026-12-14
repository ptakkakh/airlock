import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Archivo, Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import "./workspace.css";
import "./motion.css";
import { Providers } from "@/components/Providers";
import { CloudPassage } from "@/components/landing/CloudPassage";

// Display: Archivo at an expanded width, the cut of airport wayfinding. Text: Hanken Grotesk.
// Mono only where the value is machine data (addresses, signatures, flight numbers).
const display = Archivo({ subsets: ["latin", "latin-ext"], variable: "--font-archivo", axes: ["wdth"], display: "swap" });
const text = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--font-hanken", display: "swap" });

export const metadata: Metadata = {
  title: "Airlock",
  description: "Your SOL or token send to a stranger waits in a Solana program while an AI control tower checks the recipient with CoinGecko data.",
  icons: { icon: "/icon.svg" },
  appleWebApp: { capable: true, title: "Airlock", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b1220",
};

// The app always runs on the night sky: over the daylight sky, body text and grey labels sank into the
// clouds. The landing keeps its daylight; its styles do not read the theme.
const themeBoot = `document.documentElement.dataset.theme='dark'`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={`${display.variable} ${text.variable}`} suppressHydrationWarning>
      <head>
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body>
        <Providers><CloudPassage>{children}</CloudPassage></Providers>
      </body>
    </html>
  );
}
