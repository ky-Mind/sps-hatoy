import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

// Server data sekolah SPS Hatoy: login Google, anggota sekolah, data bersama, riwayat perubahan.
export default defineConfig(({ mode }) => ({
  worker: {
    name: "sps-hatoy-api",
    entrypoint,
    compatibilityDate: "2026-12-01",
    env: {
      DB: bindings.d1({ name: "sps-hatoy-db" }),
      // Login uji coba ("dev:email") hanya aktif saat `cf dev` di komputer sendiri.
      DEV_LOGIN: bindings.text(mode === "development" ? "1" : "0"),
      // Hanya token Google dari project Google Cloud "sps hatoy" (nomor project 117959730062) yang diterima.
      GOOGLE_PROJECT: bindings.text("117959730062"),
    },
  },
}));
