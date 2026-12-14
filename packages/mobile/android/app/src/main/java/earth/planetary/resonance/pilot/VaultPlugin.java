package earth.planetary.resonance.pilot;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileNotFoundException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import org.json.JSONObject;

@CapacitorPlugin(name = "DeviceVault")
public class VaultPlugin extends Plugin {
    private static final String LEGACY = "resonance-v1-storage-key";

    @PluginMethod public void pushConfigured(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ready", getContext().getResources().getIdentifier(
            "google_app_id", "string", getContext().getPackageName()) != 0);
        call.resolve(result);
    }

    @PluginMethod public void open(PluginCall call) {
        try {
            String key = loadKey(getContext(), Boolean.TRUE.equals(call.getBoolean("create")));
            JSObject result = new JSObject();
            result.put("value", key);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("This device could not unlock its secure storage.");
        }
    }

    static synchronized String loadKey(Context context, boolean create) throws Exception {
        DeviceSecret vault = DeviceSecret.vault(context);
        SharedPreferences legacy = context.getSharedPreferences("cap_sec", Context.MODE_PRIVATE);
        String key;
        try {
            key = vault.read().getString("key");
        } catch (FileNotFoundException missing) {
            if (legacy.contains(LEGACY)) {
                // Read the previous plugin format without invoking its cleartext fallback
                // or its destructive recovery on RSA errors.
                byte[] saved = Base64.decode(legacy.getString(LEGACY, ""), Base64.DEFAULT);
                if (saved.length != 44) {
                    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
                    store.load(null);
                    Cipher cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding");
                    cipher.init(Cipher.DECRYPT_MODE, store.getKey(context.getPackageName() + "_cap_sec", null));
                    saved = cipher.doFinal(saved);
                }
                key = new String(saved, StandardCharsets.UTF_8);
            } else {
                if (!create) throw missing;
                byte[] bytes = new byte[32];
                new SecureRandom().nextBytes(bytes);
                key = Base64.encodeToString(bytes, Base64.NO_WRAP);
            }
            if (Base64.decode(key, Base64.NO_WRAP).length != 32) throw new IllegalStateException();
            vault.save(new JSONObject().put("key", key));
            if (!key.equals(vault.read().getString("key"))) throw new IllegalStateException();
        }
        if (legacy.contains(LEGACY) && !legacy.edit().remove(LEGACY).commit()) throw new IllegalStateException();
        return key;
    }
}
