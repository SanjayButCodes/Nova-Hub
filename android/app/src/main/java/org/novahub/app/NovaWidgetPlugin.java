package org.novahub.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

@CapacitorPlugin(name = "NovaWidget")
public class NovaWidgetPlugin extends Plugin {

    static final String PREFS = "nova_widget";

    /**
     * update({ alarmLabel?, alarmTime?, eventTitle?, eventTime?, updatedAt?, focus?, tasks?, habits?, nova? }).
     * The alarm/meeting fields are always replaced; each optional group is replaced only when present
     * (null clears it), so an older web build that sends just the first fields keeps working.
     */
    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        JSObject data = call.getData();
        SharedPreferences.Editor ed = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        putOrRemove(ed, "alarmLabel", call.getString("alarmLabel"));
        putOrRemove(ed, "alarmTime", call.getString("alarmTime"));
        putOrRemove(ed, "eventTitle", call.getString("eventTitle"));
        putOrRemove(ed, "eventTime", call.getString("eventTime"));
        ed.putLong("updatedAt", data.optLong("updatedAt", System.currentTimeMillis()));

        if (data.has("focus")) {
            JSObject focus = call.getObject("focus");
            if (focus == null) {
                ed.remove("focusPhase").remove("focusRunning").remove("focusEndsAt").remove("focusRemaining");
            } else {
                ed.putString("focusPhase", "break".equals(focus.optString("phase")) ? "break" : "focus");
                ed.putBoolean("focusRunning", focus.optBoolean("running", false));
                ed.putLong("focusEndsAt", focus.isNull("endsAt") ? 0L : focus.optLong("endsAt", 0L));
                ed.putInt("focusRemaining", Math.max(0, focus.optInt("remainingSeconds", 0)));
            }
        }

        if (data.has("tasks")) {
            JSObject tasks = call.getObject("tasks");
            if (tasks == null) {
                ed.remove("tasksOpen").remove("tasksItems");
            } else {
                ed.putInt("tasksOpen", Math.max(0, tasks.optInt("open", 0)));
                ed.putString("tasksItems", joinItems(tasks.optJSONArray("items")));
            }
        }

        if (data.has("habits")) {
            JSObject habits = call.getObject("habits");
            if (habits == null) {
                ed.remove("habitsDone").remove("habitsTotal").remove("habitsItems");
            } else {
                int total = Math.max(0, habits.optInt("total", 0));
                ed.putInt("habitsTotal", total);
                ed.putInt("habitsDone", Math.min(total, Math.max(0, habits.optInt("done", 0))));
                ed.putString("habitsItems", joinItems(habits.optJSONArray("items")));
            }
        }

        if (data.has("nova")) {
            JSObject nova = call.getObject("nova");
            if (nova == null) {
                ed.remove("novaOnline").remove("novaWifi").remove("novaLastSeen");
            } else {
                ed.putBoolean("novaOnline", nova.optBoolean("online", false));
                putOrRemove(ed, "novaWifi", nova.isNull("wifi") ? null : nova.optString("wifi"));
                ed.putLong("novaLastSeen", nova.isNull("lastSeenAt") ? 0L : nova.optLong("lastSeenAt", 0L));
            }
        }
        ed.apply();

        NovaBaseWidgetProvider.refreshAll(ctx);

        call.resolve(new JSObject());
    }

    /** At most three single-line entries, joined with "\n" for the SharedPreferences string. */
    private static String joinItems(JSONArray array) {
        if (array == null) return "";
        StringBuilder out = new StringBuilder();
        int added = 0;
        for (int i = 0; i < array.length() && added < 3; i++) {
            String item = array.optString(i, "").replace('\n', ' ').trim();
            if (item.isEmpty()) continue;
            if (added > 0) out.append('\n');
            out.append(item);
            added++;
        }
        return out.toString();
    }

    private static void putOrRemove(SharedPreferences.Editor ed, String key, String value) {
        if (value == null || value.trim().isEmpty()) {
            ed.remove(key);
        } else {
            ed.putString(key, value.trim());
        }
    }
}
