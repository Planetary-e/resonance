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

// Encrypt the entire scoped enrollment, including long invitation URLs.
// A Keystore failure prevents enrollment instead of falling back to cleartext.
final class OvernightEnrollment {
    private static final String ALIAS = "resonance-overnight-aes-v1";
    private final AtomicFile file;

    OvernightEnrollment(Context context) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "overnight-enrollment"));
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null) return existing;
        if (!create) throw new IllegalStateException("Enrollment key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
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
        if (sealed.length < 28) throw new IllegalStateException("Incomplete enrollment");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Arrays.copyOf(sealed, 12)));
        byte[] clear = cipher.doFinal(sealed, 12, sealed.length - 12);
        return new JSONObject(new String(clear, StandardCharsets.UTF_8));
    }
}
