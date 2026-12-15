
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./App.jsx";
import { CartProvider } from "./context/CartContext";

// The admin pages double as an installable app ("Scentorini Admin" on the home screen).
// Only /admin pages get the app manifest, so the storefront isn't affected.
if (window.location.pathname.startsWith("/admin")) {
  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    document.head.appendChild(el);
  };
  add("link", { rel: "manifest", href: "/admin.webmanifest" });
  add("link", { rel: "apple-touch-icon", href: "/admin-app/apple-touch-icon.png" });
  add("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
  add("meta", { name: "mobile-web-app-capable", content: "yes" });
  add("meta", { name: "apple-mobile-web-app-title", content: "Scentorini" });
  add("meta", { name: "apple-mobile-web-app-status-bar-style", content: "default" });
  add("meta", { name: "theme-color", content: "#1C3C85" });
  document.title = "Scentorini Admin";
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/admin-sw.js", { scope: "/admin" }).catch(() => {});
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <CartProvider>
        <App />
      </CartProvider>
    </BrowserRouter>
  </StrictMode>
);
