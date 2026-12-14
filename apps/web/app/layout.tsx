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
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f5f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1220" },
  ],
};

// set the theme before first paint (no flash): Telegram theme > OS preference
const themeBoot = `try{var d=matchMedia('(prefers-color-scheme: dark)').matches;var t=window.Telegram&&Telegram.WebApp&&Telegram.WebApp.colorScheme;document.documentElement.dataset.theme=(t?t==='dark':d)?'dark':'light'}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`} suppressHydrationWarning>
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
