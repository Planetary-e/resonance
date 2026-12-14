package earth.planetary.resonance.pilot;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.*;
import java.io.ByteArrayInputStream;
import org.json.JSONObject;

// Runs without a Capacitor activity, including after process reclamation.
public class OvernightJob extends JobService {
    private static OvernightJob current;
    static boolean foreground;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private JobParameters grant;
    private BroadcastReceiver power;
    private WebView worker;
    private VolunteerSocket transport;
    private ConnectivityManager.NetworkCallback observer;

    static void interrupt() { if (current != null) current.finish(); }

    private boolean eligible() {
        ConnectivityManager manager = getSystemService(ConnectivityManager.class);
        NetworkCapabilities path = manager.getNetworkCapabilities(manager.getActiveNetwork());
        Intent power = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return !foreground && power != null && power.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0 &&
            path != null && path.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
            !path.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) &&
            path.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
    }

    @Override public boolean onStartJob(JobParameters params) {
        if (!eligible()) { Log.i("ResonanceJob", "Grant skipped by power or network policy"); return false; }
        try {
            JSONObject enrollment = new OvernightEnrollment(this).read();
            grant = params;
            current = this;
            power = new BroadcastReceiver() {
                @Override public void onReceive(Context context, Intent intent) { if (!eligible()) finish(); }
            };
            registerReceiver(power, new IntentFilter(Intent.ACTION_POWER_DISCONNECTED));
            worker = new WebView(this);
            Network wifi = getSystemService(ConnectivityManager.class).getActiveNetwork();
            if (wifi == null || !eligible()) { clear(); return false; }
            transport = new VolunteerSocket(worker, wifi, enrollment.getString("endpoint"));
            worker.addJavascriptInterface(transport, "VolunteerTransport");
            worker.getSettings().setJavaScriptEnabled(true);
            worker.getSettings().setDomStorageEnabled(true);
            worker.getSettings().setAllowFileAccess(false);
            worker.getSettings().setAllowContentAccess(false);
            worker.setWebChromeClient(new WebChromeClient() {
                @Override public boolean onConsoleMessage(ConsoleMessage message) {
                    // Report the stage only. Raw script and network errors can contain private data.
                    if (message.message().startsWith("resonance-worker: ")) {
                        String stage = message.message().substring(18);
                        if (stage.matches("[A-Za-z ’-]{1,60}")) Log.i("ResonanceJob", stage);
                    }
                    return true;
                }
            });
            worker.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) { return true; }
                @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
                    try {
                        if ("https://localhost/overnight.js".equals(r.getUrl().toString()))
                            return new WebResourceResponse("application/javascript", "UTF-8", getAssets().open("public/overnight.js"));
                    } catch (Exception ignored) {}
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                @Override public void onPageFinished(WebView w, String url) {
                    if (w != worker || !eligible()) { finish(); return; }
                    w.evaluateJavascript("window.startOvernight(" + JSONObject.quote(enrollment.optString("endpoint")) +
                        "," + JSONObject.quote(enrollment.optString("key")) + "); true",
                        value -> Log.i("ResonanceJob", "true".equals(value) ? "Worker script started" : "Worker script unavailable"));
                }
                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    if (worker == view) finish();
                    return true;
                }
            });
            observer = new ConnectivityManager.NetworkCallback() {
                @Override public void onLost(Network n) { if (!eligible()) finish(); }
                @Override public void onCapabilitiesChanged(Network n, NetworkCapabilities caps) { if (!eligible()) finish(); }
            };
            getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(observer, handler);
            String html = "<meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; script-src https://localhost; connect-src 'none'\"><script src='/overnight.js'></script>";
            worker.loadDataWithBaseURL("https://localhost/", html, "text/html", "UTF-8", null);
            handler.postDelayed(this::finish, 90_000);
            return true;
        } catch (Exception e) { Log.w("ResonanceJob", "Unable to initialize: " + e.getClass().getSimpleName()); clear(); return false; }
    }

    @Override public boolean onStopJob(JobParameters p) { clear(); return false; }
    @Override public void onDestroy() { clear(); super.onDestroy(); }
    private void finish() {
        JobParameters p = grant;
        clear();
        if (p != null) jobFinished(p, false);
    }
    private void clear() {
        current = null;
        grant = null;
        handler.removeCallbacksAndMessages(null);
        if (power != null) { unregisterReceiver(power); power = null; }
        if (observer != null) {
            getSystemService(ConnectivityManager.class).unregisterNetworkCallback(observer);
            observer = null;
        }
        if (transport != null) { transport.stop(); transport = null; }
        if (worker != null) {
            worker.removeJavascriptInterface("VolunteerTransport");
            worker.stopLoading();
            worker.destroy();
            worker = null;
        }
    }
}
