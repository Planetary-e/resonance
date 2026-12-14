package earth.planetary.resonance.pilot;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

// Separate Keystore keys and atomic files for foreground and overnight secrets.
// A Keystore failure fails closed instead of falling back to cleartext.
final class DeviceSecret {
    private final String alias;
    private final AtomicFile file;

    static DeviceSecret overnight(Context context) {
        return new DeviceSecret(context, "overnight-enrollment", "resonance-overnight-aes-v1");
    }

    static DeviceSecret vault(Context context) {
        return new DeviceSecret(context, "vault-key", "resonance-vault-aes-v1");
    }

    private DeviceSecret(Context context, String name, String alias) {
        this.alias = alias;
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), name));
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(alias, null);
        if (existing != null) return existing;
        if (!create) throw new IllegalStateException("Device key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    void clear() { file.delete(); }

    void save(JSONObject value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] iv = cipher.getIV();
        if (iv.length != 12) throw new IllegalStateException("Unexpected GCM IV length");
        byte[] sealed = cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8));
        FileOutputStream out = file.startWrite();
        try {
            out.write(iv);
            out.write(sealed);
            file.finishWrite(out);
        } catch (Exception e) { file.failWrite(out); throw e; }
    }

    JSONObject read() throws Exception {
        byte[] sealed = file.readFully();
        if (sealed.length < 28) throw new IllegalStateException("Incomplete device secret");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Arrays.copyOf(sealed, 12)));
        byte[] clear = cipher.doFinal(sealed, 12, sealed.length - 12);
        return new JSONObject(new String(clear, StandardCharsets.UTF_8));
    }
}
