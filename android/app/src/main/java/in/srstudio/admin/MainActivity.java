package in.srstudio.admin;

import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.content.pm.PackageManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.BridgeActivity;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class MainActivity extends BridgeActivity {
    private static final String RELEASE_API = "https://api.github.com/repos/srcreativ/srcreativ/releases/latest";
    private static final String APK_FILE_NAME = "sr-studio-admin-update.apk";
    private static final String UPDATE_CHANNEL_ID = "sr_studio_updates";
    private static final int UPDATE_NOTIFICATION_ID = 4102;
    private static final String PREFS = "sr_studio_app_preferences";
    private static final String KEY_PERMISSION_EDUCATION_SHOWN = "permission_education_v2";
    private static final String KEY_NOTIFIED_UPDATE_VERSION = "notified_update_version";
    private static final String EXTRA_SHOW_UPDATE_DIALOG = "show_update_dialog";
    private final ExecutorService updateExecutor = Executors.newSingleThreadExecutor();
    private String pendingUpdateAssetUrl;
    private AlertDialog downloadProgressDialog;
    private android.widget.ProgressBar downloadProgressBar;
    private android.widget.TextView downloadProgressText;

    /** Exposes only the explicit update action to the authenticated web UI. */
    private final class AndroidUpdateBridge {
        @JavascriptInterface
        public void checkForUpdates() {
            checkForGithubUpdate(true);
        }

        /** Called by the authenticated web UI; the JWT is never stored on disk. */
        @JavascriptInterface
        public void registerPushToken(String accessToken) {
            if (accessToken == null || accessToken.length() < 20 || accessToken.length() > 4096) return;
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (task.isSuccessful() && task.getResult() != null) {
                    registerPushTokenWithWorker(task.getResult(), accessToken);
                }
            });
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
        getWindow().setNavigationBarColor(android.graphics.Color.rgb(21, 20, 18));
        WindowInsetsControllerCompat insets =
            new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        insets.setAppearanceLightStatusBars(false);
        insets.setAppearanceLightNavigationBars(false);
        enableImmersiveMode();
        configureWebView();
        showPermissionEducationIfNeeded();
        scheduleInquiryPolling();
        checkForGithubUpdate(getIntent().getBooleanExtra(EXTRA_SHOW_UPDATE_DIALOG, false));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent.getBooleanExtra(EXTRA_SHOW_UPDATE_DIALOG, false)) checkForGithubUpdate(true);
    }

    @Override
    public void onResume() {
        super.onResume();
        enableImmersiveMode();
        if (pendingUpdateAssetUrl != null && canInstallUpdates()) {
            String assetUrl = pendingUpdateAssetUrl;
            pendingUpdateAssetUrl = null;
            downloadUpdate(assetUrl);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) enableImmersiveMode();
    }

    /**
     * The admin shell is a fullscreen workspace. System bars stay hidden while
     * it is active and can still be revealed temporarily with an edge swipe.
     */
    private void enableImmersiveMode() {
        WindowInsetsControllerCompat insets =
            new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        insets.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        );
        insets.hide(
            WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.navigationBars()
        );
    }

    private void showPermissionEducationIfNeeded() {
        if (getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_PERMISSION_EDUCATION_SHOWN, false)) return;
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(KEY_PERMISSION_EDUCATION_SHOWN, true).apply();
        new AlertDialog.Builder(this)
            .setTitle("Allow useful permissions")
            .setMessage(
                "Notifications let SR Studio Admin show new inquiry and update alerts in your status bar.\n\n" +
                "Installing updates lets the app open Android's installer after you choose to download a verified SR Studio update."
            )
            .setNegativeButton("Not now", null)
            .setPositiveButton("Continue", (dialog, which) -> requestNotificationPermission())
            .show();
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 2001);
        } else {
            showInstallPermissionEducation(null);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 2001) showInstallPermissionEducation(null);
    }

    private void scheduleInquiryPolling() {
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();
        OneTimeWorkRequest initialRequest = new OneTimeWorkRequest.Builder(InquiryPollWorker.class)
            .setConstraints(constraints)
            .build();
        WorkManager.getInstance(getApplicationContext()).enqueueUniqueWork(
            "sr-studio-inquiry-poll-initial", ExistingWorkPolicy.KEEP, initialRequest
        );
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
            InquiryPollWorker.class, 15, TimeUnit.MINUTES
        ).setConstraints(constraints).build();
        WorkManager.getInstance(getApplicationContext()).enqueueUniquePeriodicWork(
            "sr-studio-inquiry-poll", ExistingPeriodicWorkPolicy.UPDATE, request
        );
    }

    private void configureWebView() {
        WebView webView = getBridge().getWebView();
        webView.getSettings().setUseWideViewPort(false);
        webView.getSettings().setLoadWithOverviewMode(false);
        webView.addJavascriptInterface(new AndroidUpdateBridge(), "SRStudioAndroid");
    }

    private void registerPushTokenWithWorker(String token, String accessToken) {
        updateExecutor.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(
                    "https://srcreativ.srcreativ92.workers.dev/api/admin/push-token"
                ).openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + accessToken);
                byte[] body = ("{\"token\":\"" + token.replace("\\", "\\\\").replace("\"", "\\\"") + "\"}")
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                connection.getOutputStream().write(body);
                connection.getResponseCode();
            } catch (Exception ignored) {
                // A later authenticated session will retry registration.
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    private void checkForGithubUpdate(boolean initiatedByUser) {
        updateExecutor.execute(() -> {
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(RELEASE_API).openConnection();
                connection.setRequestProperty("Accept", "application/vnd.github+json");
                connection.setRequestProperty("User-Agent", "SR-Studio-Admin-Updater");
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return;

                StringBuilder response = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream()))) {
                    String line;
                    while ((line = reader.readLine()) != null) response.append(line);
                }
                JSONObject release = new JSONObject(response.toString());
                String latest = release.optString("tag_name", "").replaceFirst("^android-v", "");
                String assetUrl = findApkAsset(release.optJSONArray("assets"));
                if (assetUrl != null && compareVersions(latest, BuildConfig.VERSION_NAME) > 0) {
                    String releaseNotes = releaseNotes(release.optString("body", ""));
                    runOnUiThread(() -> {
                        postUpdateAvailableNotification(latest);
                        if (initiatedByUser) promptForUpdate(latest, assetUrl, releaseNotes);
                    });
                } else if (initiatedByUser) {
                    runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "SR Studio Admin is up to date",
                        Toast.LENGTH_SHORT
                    ).show());
                }
            } catch (Exception ignored) {
                if (initiatedByUser) {
                    runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "Couldn't check for updates. Please try again.",
                        Toast.LENGTH_SHORT
                    ).show());
                }
            }
        });
    }

    private String findApkAsset(JSONArray assets) {
        if (assets == null) return null;
        for (int index = 0; index < assets.length(); index++) {
            JSONObject asset = assets.optJSONObject(index);
            if (asset == null) continue;
            String name = asset.optString("name", "").toLowerCase();
            if (name.endsWith(".apk")) return asset.optString("browser_download_url", null);
        }
        return null;
    }

    private String releaseNotes(String rawNotes) {
        String notes = rawNotes
            .replaceAll("(?m)^#{1,6}\\s*", "")
            .replaceAll("(?m)^[-*]\\s*", "• ")
            .replaceAll("\\[([^\\]]+)]\\([^\\)]+\\)", "$1")
            .replaceAll("(?im)^.*full changelog:.*$", "")
            .trim();
        if (notes.isEmpty()) return "Bug fixes and improvements.";
        return notes.length() > 600 ? notes.substring(0, 597).trim() + "…" : notes;
    }

    private void promptForUpdate(String version, String assetUrl, String releaseNotes) {
        new AlertDialog.Builder(this)
            .setTitle("SR Studio update available")
            .setMessage(
                "Version " + version + " is ready to install.\n\nWhat's new:\n" + releaseNotes
            )
            .setNegativeButton("Later", null)
            .setPositiveButton("Download", (dialog, which) -> downloadUpdate(assetUrl))
            .show();
    }

    private void downloadUpdate(String assetUrl) {
        if (!canInstallUpdates()) {
            showInstallPermissionEducation(assetUrl);
            return;
        }
        startUpdateDownload(assetUrl);
    }

    private boolean canInstallUpdates() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls();
    }

    private void showInstallPermissionEducation(String assetUrl) {
        if (canInstallUpdates()) {
            if (assetUrl != null) startUpdateDownload(assetUrl);
            return;
        }
        pendingUpdateAssetUrl = assetUrl;
        new AlertDialog.Builder(this)
            .setTitle("Allow SR Studio updates")
            .setMessage(
                "Android needs your approval before this app can open the installer for a future SR Studio update. " +
                "This is only used after you choose Download in the update screen."
            )
            .setNegativeButton("Not now", null)
            .setPositiveButton("Open settings", (dialog, which) -> {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            settings.setData(Uri.parse("package:" + getPackageName()));
            startActivity(settings);
            })
            .show();
    }

    private void startUpdateDownload(String assetUrl) {
        showDownloadProgressDialog();
        updateExecutor.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(assetUrl).openConnection();
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(30000);
                connection.setRequestProperty("Accept", "application/vnd.android.package-archive");
                int status = connection.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) throw new IllegalStateException("Download failed");
                long totalBytes = connection.getContentLengthLong();
                File directory = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (directory == null) throw new IllegalStateException("Storage unavailable");
                File apk = new File(directory, APK_FILE_NAME);
                long received = 0;
                try (
                    BufferedInputStream input = new BufferedInputStream(connection.getInputStream());
                    FileOutputStream output = new FileOutputStream(apk, false)
                ) {
                    byte[] buffer = new byte[8192];
                    int read;
                    int lastProgress = -1;
                    while ((read = input.read(buffer)) != -1) {
                        output.write(buffer, 0, read);
                        received += read;
                        int progress = totalBytes > 0 ? (int) Math.min(100, (received * 100) / totalBytes) : -1;
                        if (progress != lastProgress) {
                            lastProgress = progress;
                            updateDownloadProgress(progress);
                        }
                    }
                }
                updateDownloadProgress(100);
                runOnUiThread(this::installDownloadedApk);
            } catch (Exception ignored) {
                runOnUiThread(() -> {
                    dismissDownloadProgress();
                    Toast.makeText(MainActivity.this, "Couldn't download the update. Please try again.", Toast.LENGTH_SHORT).show();
                });
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
    }

    private void showDownloadProgressDialog() {
        android.widget.LinearLayout layout = new android.widget.LinearLayout(this);
        layout.setOrientation(android.widget.LinearLayout.VERTICAL);
        int padding = (int) (24 * getResources().getDisplayMetrics().density);
        layout.setPadding(padding, 0, padding, 0);
        downloadProgressText = new android.widget.TextView(this);
        downloadProgressText.setText("Downloading update… 0%");
        downloadProgressBar = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        downloadProgressBar.setMax(100);
        downloadProgressBar.setProgress(0);
        layout.addView(downloadProgressText);
        layout.addView(downloadProgressBar);
        downloadProgressDialog = new AlertDialog.Builder(this)
            .setTitle("Downloading SR Studio update")
            .setView(layout)
            .setNegativeButton("Continue in background", null)
            .setCancelable(false)
            .show();
    }

    private void updateDownloadProgress(int progress) {
        runOnUiThread(() -> {
            if (downloadProgressBar != null) {
                downloadProgressBar.setIndeterminate(progress < 0);
                if (progress >= 0) downloadProgressBar.setProgress(progress);
            }
            if (downloadProgressText != null)
                downloadProgressText.setText(progress >= 0 ? "Downloading update… " + progress + "%" : "Downloading update…");
            postUpdateProgressNotification(progress);
        });
    }

    private void dismissDownloadProgress() {
        if (downloadProgressDialog != null && downloadProgressDialog.isShowing()) downloadProgressDialog.dismiss();
        downloadProgressDialog = null;
        downloadProgressBar = null;
        downloadProgressText = null;
    }

    private void postUpdateAvailableNotification(String version) {
        if (!canPostNotifications()) return;
        String lastVersion = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_NOTIFIED_UPDATE_VERSION, "");
        if (version.equals(lastVersion)) return;
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_NOTIFIED_UPDATE_VERSION, version).apply();
        Intent intent = new Intent(this, MainActivity.class).putExtra(EXTRA_SHOW_UPDATE_DIALOG, true);
        android.app.PendingIntent pendingIntent = android.app.PendingIntent.getActivity(
            this, 7001, intent,
            android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, UPDATE_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_sr_studio_launcher)
            .setContentTitle("SR Studio update available")
            .setContentText("Version " + version + " is ready. Tap to see what’s new.")
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT);
        NotificationManagerCompat.from(this).notify(UPDATE_NOTIFICATION_ID, notification.build());
    }

    private void postUpdateProgressNotification(int progress) {
        if (!canPostNotifications()) return;
        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, UPDATE_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_sr_studio_launcher)
            .setContentTitle("Downloading SR Studio update")
            .setContentText(progress >= 0 ? progress + "% complete" : "Downloading…")
            .setOnlyAlertOnce(true)
            .setOngoing(progress >= 0 && progress < 100)
            .setProgress(100, Math.max(progress, 0), progress < 0)
            .setPriority(NotificationCompat.PRIORITY_LOW);
        NotificationManagerCompat.from(this).notify(UPDATE_NOTIFICATION_ID, notification.build());
    }

    private boolean canPostNotifications() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.NotificationChannel channel = new android.app.NotificationChannel(
                UPDATE_CHANNEL_ID, "App updates", android.app.NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("SR Studio Admin update availability and download progress");
            getSystemService(android.app.NotificationManager.class).createNotificationChannel(channel);
        }
        return true;
    }

    private void installDownloadedApk() {
        File apk = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), APK_FILE_NAME);
        if (!apk.exists()) return;
        Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
        Intent install = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        dismissDownloadProgress();
        NotificationManagerCompat.from(this).cancel(UPDATE_NOTIFICATION_ID);
        startActivity(install);
    }

    private int compareVersions(String left, String right) {
        String[] a = left.split("\\.");
        String[] b = right.split("\\.");
        int count = Math.max(a.length, b.length);
        for (int index = 0; index < count; index++) {
            int x = index < a.length ? parseVersionPart(a[index]) : 0;
            int y = index < b.length ? parseVersionPart(b[index]) : 0;
            if (x != y) return Integer.compare(x, y);
        }
        return 0;
    }

    private int parseVersionPart(String value) {
        try { return Integer.parseInt(value.replaceAll("[^0-9]", "")); }
        catch (NumberFormatException ignored) { return 0; }
    }

    @Override
    public void onDestroy() {
        updateExecutor.shutdownNow();
        super.onDestroy();
    }
}
