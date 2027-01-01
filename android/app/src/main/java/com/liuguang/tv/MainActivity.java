package com.liuguang.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInstaller;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/*
 * 流光安卓外壳：加载内置网页（assets/web），并负责检查、下载、安装新版本 APK。
 * 更新来源：GitHub Releases（https://github.com/cy1380990555-gif/AI-TV/releases）。
 */
public class MainActivity extends Activity {

  private static final String ASSET_HOST = "appassets.androidplatform.net";
  private static final String START_URL = "https://" + ASSET_HOST + "/index.html";
  private static final String RELEASES_API = "https://api.github.com/repos/cy1380990555-gif/AI-TV/releases/latest";
  private static final String ACTION_INSTALL_STATUS = "com.liuguang.tv.INSTALL_STATUS";
  private static final String PREFS = "liuguang";
  private static final long AUTO_CHECK_INTERVAL = 6L * 3600 * 1000;

  private FrameLayout root;
  private WebView web;
  private View customView;
  private WebChromeClient.CustomViewCallback customCallback;
  private SharedPreferences prefs;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private boolean checking = false;
  private boolean receiverRegistered = false;
  private AlertDialog downloadDialog;
  private ProgressBar downloadBar;
  private TextView downloadLabel;
  private final Map<String, String> mimes = new HashMap<>();

  private final BroadcastReceiver installReceiver = new BroadcastReceiver() {
    @Override public void onReceive(Context context, Intent intent) {
      int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
      if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
        Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
        if (confirm != null) {
          confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
          startActivity(confirm);
        }
      } else if (status == PackageInstaller.STATUS_SUCCESS) {
        toast("更新完成");
      } else {
        String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        toast("没有安装成功" + (msg != null && msg.length() > 0 ? "：" + msg : ""));
      }
    }
  };

  @Override protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

    root = new FrameLayout(this);
    root.setBackgroundColor(Color.BLACK);
    web = new WebView(this);
    root.addView(web, new FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(root);

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    web.setWebViewClient(new AssetClient());
    web.setWebChromeClient(new Chrome());
    web.addJavascriptInterface(new Bridge(), "LGAndroid");
    web.loadUrl(START_URL);

    IntentFilter filter = new IntentFilter(ACTION_INSTALL_STATUS);
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(installReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
    else registerReceiver(installReceiver, filter);
    receiverRegistered = true;

    // 打开 App 后自动检查一次更新（6 小时内不重复）
    ui.postDelayed(this::maybeAutoCheck, 2500);
  }

  @Override protected void onDestroy() {
    if (receiverRegistered) {
      try { unregisterReceiver(installReceiver); } catch (Exception ignored) {}
      receiverRegistered = false;
    }
    if (web != null) {
      try { web.destroy(); } catch (Exception ignored) {}
    }
    super.onDestroy();
  }

  @Override public void onBackPressed() {
    if (customView != null) {
      hideCustomView();
      return;
    }
    // 页面里有弹层就关弹层，否则退出
    web.evaluateJavascript(
      "(function(){var o=document.querySelector('.overlay.show,.drawer.show');return o?o.id:'';})()",
      value -> {
        if (value != null && !value.equals("\"\"") && !value.equals("null")) {
          web.evaluateJavascript(
            "(function(){document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));})()",
            null);
        } else {
          finish();
        }
      });
  }

  /* ---------------- 内置网页 ---------------- */

  private class AssetClient extends WebViewClient {
    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      Uri u = request.getUrl();
      if (u == null || !ASSET_HOST.equals(u.getHost())) return null;
      String p = u.getPath();
      if (p == null || p.isEmpty() || p.equals("/")) p = "/index.html";
      while (p.startsWith("/")) p = p.substring(1);
      if (p.contains("..")) return notFound();
      String mime = guessMime(p);
      boolean text = mime.startsWith("text/") || mime.contains("json") || mime.contains("javascript") || mime.contains("svg");
      try {
        InputStream in = getAssets().open("web/" + p);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        return new WebResourceResponse(mime, text ? "utf-8" : null, 200, "OK", headers, in);
      } catch (IOException e) {
        return notFound();
      }
    }
  }

  private WebResourceResponse notFound() {
    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
      new HashMap<String, String>(), new ByteArrayInputStream("Not found".getBytes(StandardCharsets.UTF_8)));
  }

  private String guessMime(String p) {
    int dot = p.lastIndexOf('.');
    String ext = dot >= 0 ? p.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
    if (mimes.isEmpty()) {
      mimes.put("html", "text/html");
      mimes.put("js", "application/javascript");
      mimes.put("css", "text/css");
      mimes.put("json", "application/json");
      mimes.put("png", "image/png");
      mimes.put("jpg", "image/jpeg");
      mimes.put("jpeg", "image/jpeg");
      mimes.put("svg", "image/svg+xml");
      mimes.put("webmanifest", "application/manifest+json");
      mimes.put("ico", "image/x-icon");
      mimes.put("txt", "text/plain");
    }
    String m = mimes.get(ext);
    return m != null ? m : "application/octet-stream";
  }

  private class Chrome extends WebChromeClient {
    @Override public void onShowCustomView(View view, CustomViewCallback callback) {
      if (customView != null) { callback.onCustomViewHidden(); return; }
      customView = view;
      customCallback = callback;
      root.addView(view, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
      web.setVisibility(View.GONE);
    }

    @Override public void onHideCustomView() {
      hideCustomView();
    }
  }

  private void hideCustomView() {
    if (customView == null) return;
    root.removeView(customView);
    customView = null;
    web.setVisibility(View.VISIBLE);
    if (customCallback != null) {
      customCallback.onCustomViewHidden();
      customCallback = null;
    }
  }

  /* 网页里点「检查更新」会调这里 */
  private class Bridge {
    @JavascriptInterface public String getVersion() {
      return BuildConfig.VERSION_NAME;
    }
    @JavascriptInterface public void checkUpdate() {
      ui.post(() -> startCheck(true));
    }

    /* 播放器全屏：手机横屏 + 隐藏状态栏/导航栏；退出时恢复 */
    @JavascriptInterface public void enterPlayer() {
      ui.post(() -> {
        boolean touch = getPackageManager().hasSystemFeature("android.hardware.touchscreen");
        setRequestedOrientation(touch
          ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
          : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
          View.SYSTEM_UI_FLAG_LAYOUT_STABLE
          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
          | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
          | View.SYSTEM_UI_FLAG_FULLSCREEN
          | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
      });
    }
    @JavascriptInterface public void exitPlayer() {
      ui.post(() -> {
        boolean touch = getPackageManager().hasSystemFeature("android.hardware.touchscreen");
        setRequestedOrientation(touch
          ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
          : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        getWindow().setAttributes(lp);
      });
    }

    /* 播放器亮度与音量：左侧上下滑调亮度，右侧上下滑调音量 */
    @JavascriptInterface public float getBrightness() {
      try {
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        if (lp.screenBrightness >= 0f) return Math.max(0.05f, Math.min(1f, lp.screenBrightness));
      } catch (Exception ignored) {}
      try {
        int v = Settings.System.getInt(getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
        return Math.max(0.05f, Math.min(1f, v / 255f));
      } catch (Exception e) {
        return 0.5f;
      }
    }
    @JavascriptInterface public void setBrightness(final float v) {
      ui.post(() -> {
        try {
          WindowManager.LayoutParams lp = getWindow().getAttributes();
          lp.screenBrightness = (v < 0f)
            ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            : Math.max(0.02f, Math.min(1f, v));
          getWindow().setAttributes(lp);
        } catch (Exception ignored) {}
      });
    }
    @JavascriptInterface public float getVolume() {
      try {
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return 1f;
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
        return max > 0 ? Math.max(0f, Math.min(1f, (float) cur / max)) : 1f;
      } catch (Exception e) {
        return 1f;
      }
    }
    @JavascriptInterface public void setVolume(final float v) {
      ui.post(() -> {
        try {
          AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
          if (am == null) return;
          int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
          int idx = Math.round(Math.max(0f, Math.min(1f, v)) * max);
          am.setStreamVolume(AudioManager.STREAM_MUSIC, idx, 0);
        } catch (Exception ignored) {}
      });
    }
  }

  /* ---------------- 自动更新 ---------------- */

  private void maybeAutoCheck() {
    long last = prefs.getLong("last_check", 0);
    if (System.currentTimeMillis() - last < AUTO_CHECK_INTERVAL) return;
    startCheck(false);
  }

  private void startCheck(final boolean manual) {
    if (checking) return;
    checking = true;
    if (manual) toast("正在检查更新…");
    new Thread(() -> {
      try {
        JSONObject rel = new JSONObject(httpGetText(RELEASES_API));
        String tag = rel.optString("tag_name", "").replaceFirst("(?i)^v", "").trim();
        String notes = rel.optString("body", "");
        String apkUrl = "";
        long apkSize = 0;
        JSONArray assets = rel.optJSONArray("assets");
        if (assets != null) {
          for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a == null) continue;
            String name = a.optString("name", "");
            if (name.toLowerCase(Locale.ROOT).endsWith(".apk")) {
              apkUrl = a.optString("browser_download_url", "");
              apkSize = a.optLong("size", 0);
              break;
            }
          }
        }
        final String fTag = tag, fNotes = notes, fUrl = apkUrl;
        final long fSize = apkSize;
        ui.post(() -> {
          checking = false;
          prefs.edit().putLong("last_check", System.currentTimeMillis()).apply();
          if (fTag.isEmpty() || fUrl.isEmpty()) {
            if (manual) toast("检查失败，请稍后再试");
            return;
          }
          if (!isNewer(fTag, BuildConfig.VERSION_NAME)) {
            if (manual) toast("已是最新版本 v" + BuildConfig.VERSION_NAME);
            return;
          }
          if (!manual && fTag.equals(prefs.getString("skip_version", ""))) return;
          showUpdateDialog(fTag, fNotes, fUrl, fSize);
        });
      } catch (Exception e) {
        ui.post(() -> {
          checking = false;
          if (manual) toast("检查失败，请检查网络后再试");
        });
      }
    }, "update-check").start();
  }

  private void showUpdateDialog(final String tag, String notes, final String url, final long size) {
    StringBuilder sb = new StringBuilder();
    String[] lines = notes.split("\\r?\\n");
    int n = 0;
    for (String l : lines) {
      String t = l.replaceAll("^[#*\\-\\s]+", "").trim();
      if (t.isEmpty()) continue;
      if (t.matches("^v?\\d+\\.\\d+.*")) continue;
      sb.append(t).append('\n');
      if (++n >= 5) break;
    }
    if (size > 0) {
      if (sb.length() > 0) sb.append('\n');
      sb.append("安装包 ").append(String.format(Locale.ROOT, "%.1f MB", size / 1048576.0));
    }
    new AlertDialog.Builder(this)
      .setTitle("发现新版本 v" + tag)
      .setMessage(sb.toString().trim())
      .setPositiveButton("立即更新", (d, w) -> downloadAndInstall(tag, url, size))
      .setNegativeButton("稍后", (d, w) -> prefs.edit().putString("skip_version", tag).apply())
      .setCancelable(true)
      .show();
  }

  private int dp(int v) {
    return Math.round(v * getResources().getDisplayMetrics().density);
  }

  /* 下载进度弹窗：横向进度条 + 百分比与已下载大小 */
  private void showDownloadDialog(final String tag, final long size) {
    ui.post(() -> {
      LinearLayout box = new LinearLayout(this);
      box.setOrientation(LinearLayout.VERTICAL);
      int pad = dp(20);
      box.setPadding(pad, pad, pad, pad);
      downloadLabel = new TextView(this);
      downloadLabel.setText("正在下载 v" + tag + " …");
      box.addView(downloadLabel);
      downloadBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
      downloadBar.setMax(100);
      downloadBar.setProgress(0);
      if (size <= 0) downloadBar.setIndeterminate(true);
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
      lp.topMargin = dp(14);
      box.addView(downloadBar, lp);
      downloadDialog = new AlertDialog.Builder(this)
        .setTitle("正在更新")
        .setView(box)
        .setCancelable(false)
        .create();
      downloadDialog.show();
    });
  }

  private void updateDownloadDialog(final String tag, final long total, final long size) {
    ui.post(() -> {
      if (downloadDialog == null || !downloadDialog.isShowing() || downloadBar == null) return;
      if (size > 0) {
        int pct = (int) Math.min(100, total * 100 / size);
        downloadBar.setProgress(pct);
        downloadLabel.setText("正在下载 v" + tag + " … " + pct + "%（"
          + String.format(Locale.ROOT, "%.1f", total / 1048576.0) + " / "
          + String.format(Locale.ROOT, "%.1f", size / 1048576.0) + " MB）");
      } else {
        downloadLabel.setText("正在下载 v" + tag + " … "
          + String.format(Locale.ROOT, "%.1f", total / 1048576.0) + " MB");
      }
    });
  }

  private void closeDownloadDialog() {
    ui.post(() -> {
      if (downloadDialog != null) {
        try { if (downloadDialog.isShowing()) downloadDialog.dismiss(); } catch (Exception ignored) {}
      }
      downloadDialog = null;
      downloadBar = null;
      downloadLabel = null;
    });
  }

  private void downloadAndInstall(final String tag, final String url, final long size) {
    showDownloadDialog(tag, size);
    new Thread(() -> {
      File file = new File(getCacheDir(), "liuguang-" + tag + ".apk");
      try {
        HttpURLConnection c = open(url);
        int code = c.getResponseCode();
        if (code != 200) throw new IOException("HTTP " + code);
        long totalSize = size > 0 ? size : c.getContentLengthLong();
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
          byte[] buf = new byte[16384];
          long total = 0;
          long lastShown = 0;
          int lastPct = -1;
          int len;
          while ((len = in.read(buf)) > 0) {
            out.write(buf, 0, len);
            total += len;
            if (totalSize > 0) {
              int pct = (int) Math.min(100, total * 100 / totalSize);
              if (pct != lastPct) {
                lastPct = pct;
                updateDownloadDialog(tag, total, totalSize);
              }
            } else if (total - lastShown >= 262144) {
              lastShown = total;
              updateDownloadDialog(tag, total, 0);
            }
          }
        }
        c.disconnect();
        closeDownloadDialog();
        ui.post(() -> installApk(file));
      } catch (Exception e) {
        closeDownloadDialog();
        ui.post(() -> toast("下载失败，请稍后再试"));
      }
    }, "update-download").start();
  }

  private void installApk(final File file) {
    if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
      toast("请在接下来的页面里允许「流光」安装应用，然后再点一次更新");
      try {
        startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:" + getPackageName())));
      } catch (Exception ignored) {}
      return;
    }
    new Thread(() -> {
      try {
        PackageInstaller pi = getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params =
          new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(getPackageName());
        int id = pi.createSession(params);
        try (PackageInstaller.Session session = pi.openSession(id)) {
          try (InputStream in = new FileInputStream(file); OutputStream out = session.openWrite("base.apk", 0, file.length())) {
            byte[] buf = new byte[16384];
            int len;
            while ((len = in.read(buf)) > 0) out.write(buf, 0, len);
            session.fsync(out);
          }
          Intent status = new Intent(ACTION_INSTALL_STATUS).setPackage(getPackageName());
          int flags = PendingIntent.FLAG_UPDATE_CURRENT;
          if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
          PendingIntent piIntent = PendingIntent.getBroadcast(MainActivity.this, id, status, flags);
          session.commit(piIntent.getIntentSender());
        }
      } catch (Exception e) {
        ui.post(() -> toast("安装失败：" + (e.getMessage() == null ? "未知原因" : e.getMessage())));
      }
    }, "update-install").start();
  }

  private static boolean isNewer(String a, String b) {
    String[] x = a.split("\\.");
    String[] y = b.split("\\.");
    int n = Math.max(Math.max(x.length, y.length), 3);
    for (int i = 0; i < n; i++) {
      int p = i < x.length ? parseInt(x[i]) : 0;
      int q = i < y.length ? parseInt(y[i]) : 0;
      if (p != q) return p > q;
    }
    return false;
  }

  private static int parseInt(String s) {
    try { return Integer.parseInt(s.replaceAll("[^0-9].*$", "")); } catch (Exception e) { return 0; }
  }

  private static HttpURLConnection open(String url) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
    c.setInstanceFollowRedirects(true);
    c.setConnectTimeout(20000);
    c.setReadTimeout(60000);
    c.setRequestProperty("User-Agent", "Liuguang-Android/" + BuildConfig.VERSION_NAME);
    c.setRequestProperty("Accept", url.contains("api.github.com") ? "application/vnd.github+json" : "*/*");
    return c;
  }

  private static String httpGetText(String url) throws Exception {
    HttpURLConnection c = open(url);
    try {
      int code = c.getResponseCode();
      if (code != 200) throw new IOException("HTTP " + code);
      try (InputStream in = c.getInputStream()) {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int len;
        while ((len = in.read(buf)) > 0) bo.write(buf, 0, len);
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
      }
    } finally {
      c.disconnect();
    }
  }

  private void toast(String msg) {
    Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
  }
}
