package com.spshatoy.app;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.IntentSender;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Arrays;

/**
 * SPS Hatoy: tampilan aplikasi dibundel di assets/www dan dibuka lewat WebViewAssetLoader
 * (alamat https://appassets.androidplatform.net), jadi tidak butuh situs web.
 * Jembatan "Asli" memberi halaman: login Google (token Google Drive), simpan file ke Download,
 * dan pembersihan data perangkat saat keluar akun.
 */
public class MainActivity extends Activity {
    private static final String AWAL = "https://appassets.androidplatform.net/assets/www/index.html";
    private static final int KODE_MASUK = 41, KODE_FILE = 42;

    private WebView web;
    private ValueCallback<Uri[]> pilihFile;

    @Override
    protected void onCreate(Bundle simpan) {
        super.onCreate(simpan);
        web = new WebView(this);
        // Android 15+ memaksa tampilan sampai tepi layar: beri jarak aman supaya isi aplikasi
        // tidak tertimpa bilah status (jam, baterai), poni kamera, bilah navigasi, atau keyboard.
        android.widget.FrameLayout akar = new android.widget.FrameLayout(this);
        akar.setBackgroundColor(0xFFFFFFFF);
        akar.addView(web, new android.widget.FrameLayout.LayoutParams(-1, -1));
        setContentView(akar);
        if (Build.VERSION.SDK_INT >= 30) {
            akar.setOnApplyWindowInsetsListener((v, in) -> {
                android.graphics.Insets b = in.getInsets(android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout());
                android.graphics.Insets k = in.getInsets(android.view.WindowInsets.Type.ime());
                v.setPadding(b.left, b.top, b.right, Math.max(b.bottom, k.bottom));
                return android.view.WindowInsets.CONSUMED;
            });
            getWindow().setDecorFitsSystemWindows(false);
            android.view.WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.setSystemBarsAppearance(
                    android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                    android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(100);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("appassets.androidplatform.net".equals(u.getHost())) return false;
                // tautan luar dibuka di browser HP
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pilihFile != null) pilihFile.onReceiveValue(null);
                pilihFile = cb;
                try {
                    startActivityForResult(p.createIntent(), KODE_FILE);
                } catch (Exception e) {
                    pilihFile = null;
                    return false;
                }
                return true;
            }
        });
        // tekan lama hanya berlaku di kotak isian (salin/tempel); di luar itu tidak ada menu salin/simpan gambar
        web.setOnLongClickListener(v -> web.getHitTestResult().getType() != WebView.HitTestResult.EDIT_TEXT_TYPE);
        web.setHapticFeedbackEnabled(false);
        web.addJavascriptInterface(new Asli(), "Asli");
        if (simpan != null) web.restoreState(simpan);
        else web.loadUrl(AWAL);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    /** Tombol kembali: mundur satu halaman di aplikasi; di Beranda baru keluar. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.apBack&&window.apBack())?1:0", hasil -> {
            if (!"1".equals(hasil)) MainActivity.super.onBackPressed();
        });
    }

    private void js(String kode) {
        runOnUiThread(() -> web.evaluateJavascript(kode, null));
    }

    private void kirimToken(String token, String galat) {
        js("window.__apAuth&&window.__apAuth(" + JSONObject.quote(token == null ? "" : token) + ","
                + JSONObject.quote(galat == null ? "" : galat) + ")");
    }

    private void masukGoogle() {
        AuthorizationRequest req = AuthorizationRequest.builder()
                .setRequestedScopes(Arrays.asList(
                        new Scope("openid"), new Scope("email"), new Scope("profile")))
                .build();
        Identity.getAuthorizationClient(this).authorize(req)
                .addOnSuccessListener(r -> {
                    if (r.hasResolution() && r.getPendingIntent() != null) {
                        try {
                            startIntentSenderForResult(r.getPendingIntent().getIntentSender(), KODE_MASUK, null, 0, 0, 0);
                        } catch (IntentSender.SendIntentException e) {
                            kirimToken(null, "gagal");
                        }
                    } else kirimToken(r.getAccessToken(), null);
                })
                .addOnFailureListener(e -> kirimToken(null, (e instanceof com.google.android.gms.common.api.ApiException
                        ? "kode " + ((com.google.android.gms.common.api.ApiException) e).getStatusCode() + " " : "gagal: ") + e.getMessage()));
    }

    @Override
    protected void onActivityResult(int kode, int hasil, Intent data) {
        super.onActivityResult(kode, hasil, data);
        if (kode == KODE_MASUK) {
            if (data == null) { kirimToken(null, "batal (kode " + hasil + ")"); return; }
            try {
                AuthorizationResult r = Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(data);
                if (r.getAccessToken() == null) kirimToken(null, "batal (tanpa token)");
                else kirimToken(r.getAccessToken(), null);
            } catch (com.google.android.gms.common.api.ApiException e) {
                kirimToken(null, "kode " + e.getStatusCode() + " " + e.getMessage());
            } catch (Exception e) {
                kirimToken(null, "gagal: " + e.getMessage());
            }
        } else if (kode == KODE_FILE && pilihFile != null) {
            pilihFile.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(hasil, data));
            pilihFile = null;
        }
    }

    private void simpan(String nama, String b64, String mime) {
        try {
            byte[] isi = Base64.decode(b64, Base64.DEFAULT);
            String aman = nama.replaceAll("[\\\\/:*?\"<>|]", "_");
            Uri uri;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Downloads.DISPLAY_NAME, aman);
                cv.put(MediaStore.Downloads.MIME_TYPE, mime);
                cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SPS Hatoy");
                uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new Exception("uri");
                try (OutputStream o = getContentResolver().openOutputStream(uri)) { o.write(isi); }
            } else {
                File dir = new File(getExternalFilesDir(null), "Download");
                dir.mkdirs();
                File f = new File(dir, aman);
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(isi); }
                uri = FileProvider.getUriForFile(this, "com.spshatoy.app.berkas", f);
            }
            final Uri buka = uri;
            runOnUiThread(() -> {
                Toast.makeText(this, "Tersimpan di folder Download/SPS Hatoy: " + aman, Toast.LENGTH_LONG).show();
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(buka, mime)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(i, "Buka dengan"));
                } catch (Exception e) { }
            });
        } catch (Exception e) {
            runOnUiThread(() -> Toast.makeText(this, "File gagal disimpan", Toast.LENGTH_LONG).show());
        }
    }

    /** Jembatan yang dipanggil halaman (window.Asli). */
    private class Asli {
        @JavascriptInterface public void masuk() { runOnUiThread(MainActivity.this::masukGoogle); }

        @JavascriptInterface public void simpanFile(String nama, String b64, String mime) { simpan(nama, b64, mime); }

        /** Lupakan token Google yang disimpan Google Play services di HP ini. */
        @JavascriptInterface public void lupakan(String token) {
            new Thread(() -> {
                try { com.google.android.gms.auth.GoogleAuthUtil.clearToken(MainActivity.this, token); } catch (Exception e) { }
            }).start();
        }

        /** Keluar akun / hapus akun: hapus semua data WebView di perangkat. */
        @JavascriptInterface public void bersihkan() {
            runOnUiThread(() -> {
                WebStorage.getInstance().deleteAllData();
                CookieManager.getInstance().removeAllCookies(null);
                CookieManager.getInstance().flush();
                web.clearCache(true);
                web.clearFormData();
                web.clearHistory();
            });
        }
    }
}
