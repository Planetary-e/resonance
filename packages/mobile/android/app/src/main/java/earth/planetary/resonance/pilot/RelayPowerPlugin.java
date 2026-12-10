package earth.planetary.resonance.pilot;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "RelayPower")
public class RelayPowerPlugin extends Plugin {
    private boolean observing;
    private static JSObject snapshot(Intent intent) {
        JSObject result = new JSObject();
        result.put("external", intent != null && intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) > 0);
        return result;
    }

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            notifyListeners("powerChanged", snapshot(intent));
        }
    };

    @PluginMethod public void start(PluginCall call) {
        IntentFilter filter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
        BroadcastReceiver listener = observing ? null : receiver;
        Intent current;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            current = getContext().registerReceiver(listener, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            current = getContext().registerReceiver(listener, filter);
        }
        observing = true;
        call.resolve(snapshot(current));
    }

    private void stopObserving() {
        if (observing) {
            getContext().unregisterReceiver(receiver);
            observing = false;
        }
    }

    @PluginMethod public void stop(PluginCall call) {
        stopObserving();
        call.resolve();
    }

    @Override protected void handleOnDestroy() {
        stopObserving();
        super.handleOnDestroy();
    }
}
