package earth.planetary.resonance.pilot;

import android.net.Network;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.util.Arrays;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;
import org.json.JSONObject;

// The worker cannot choose a destination. Bind DNS and sockets to the Wi-Fi
// network admitted for this grant. TLS uses the platform trust manager.
public final class VolunteerSocket {
    private final String endpoint;
    private final OkHttpClient client;
    private final WebView view;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile WebSocket socket;
    private volatile boolean stopped;

    VolunteerSocket(WebView view, Network wifi, String endpoint) {
        this.view = view;
        this.endpoint = endpoint;
        this.client = new OkHttpClient.Builder().socketFactory(wifi.getSocketFactory())
            .dns(host -> Arrays.asList(wifi.getAllByName(host))).followRedirects(false)
            .followSslRedirects(false).retryOnConnectionFailure(false).build();
    }

    @JavascriptInterface public synchronized void open(int id) {
        if (stopped) return;
        if (socket != null) socket.cancel();
        socket = client.newWebSocket(new Request.Builder().url(endpoint).build(), new WebSocketListener() {
            @Override public void onOpen(WebSocket ws, Response response) { Log.i("ResonanceJob", "Transport opened"); event(ws, id, "open", "", 0); }
            @Override public void onMessage(WebSocket ws, String text) {
                if (text.length() <= 1024 * 1024) event(ws, id, "message", text, 0);
                else ws.close(1009, "");
            }
            @Override public void onMessage(WebSocket ws, ByteString bytes) { ws.close(1003, ""); }
            @Override public void onClosing(WebSocket ws, int code, String reason) { Log.i("ResonanceJob", "Peer close code " + code); ws.close(code, reason); }
            @Override public void onClosed(WebSocket ws, int code, String reason) { event(ws, id, "close", reason, code); }
            @Override public void onFailure(WebSocket ws, Throwable error, Response response) {
                Log.i("ResonanceJob", "Transport closed: " + error.getClass().getSimpleName());
                event(ws, id, "close", "", 1006);
            }
        });
    }

    private void event(WebSocket ws, int id, String type, String payload, int code) {
        main.post(() -> {
            if (stopped || ws != socket) return;
            view.evaluateJavascript("window.volunteerSocketEvent(" + id + "," + JSONObject.quote(type) +
                "," + JSONObject.quote(payload) + "," + code + ")", null);
        });
    }

    @JavascriptInterface public synchronized void send(String text) {
        if (!stopped && socket != null && !socket.send(text)) socket.cancel();
    }
    @JavascriptInterface public synchronized void close(int code, String reason) {
        if (!stopped && socket != null) socket.close(code, reason);
    }
    synchronized void stop() {
        stopped = true;
        if (socket != null) socket.cancel();
        socket = null;
        main.removeCallbacksAndMessages(null);
        client.dispatcher().executorService().shutdown();
        client.connectionPool().evictAll();
    }
}
