package earth.planetary.resonance.pilot;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

@CapacitorPlugin(name = "Overnight")
public class OvernightPlugin extends Plugin {
    static final int JOB = 7828;

    @PluginMethod public void configure(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                String endpoint = call.getString("endpoint");
                String key = call.getString("key");
                OvernightEnrollment store = new OvernightEnrollment(getContext());
                JobScheduler scheduler = getContext().getSystemService(JobScheduler.class);
                scheduler.cancel(JOB);
                OvernightJob.interrupt();
                if (key != null) {
                    Uri uri = Uri.parse(endpoint);
                    if (!"wss".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null ||
                        Base64.decode(key, Base64.NO_WRAP).length != 32) throw new IllegalArgumentException();
                    store.save(new JSONObject().put("endpoint", endpoint).put("key", key));
                    JobInfo job = new JobInfo.Builder(JOB, new ComponentName(getContext(), OvernightJob.class))
                        .setRequiresCharging(true).setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                        .setPersisted(true).setPeriodic(30 * 60_000L, 15 * 60_000L).build();
                    if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) throw new IllegalStateException();
                } else { store.clear(); }
                call.resolve();
            } catch (Exception e) { call.reject("Could not schedule volunteer work"); }
        });
    }
}
