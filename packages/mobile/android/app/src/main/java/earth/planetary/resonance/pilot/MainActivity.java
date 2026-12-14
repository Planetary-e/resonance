package earth.planetary.resonance.pilot;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override public void onResume() {
        OvernightJob.foreground = true;
        OvernightJob.interrupt();
        super.onResume();
    }

    @Override public void onPause() {
        OvernightJob.foreground = false;
        super.onPause();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(VaultPlugin.class);
        registerPlugin(RelayPowerPlugin.class);
        registerPlugin(OvernightPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
