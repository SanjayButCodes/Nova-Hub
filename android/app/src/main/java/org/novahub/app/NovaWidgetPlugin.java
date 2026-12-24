package org.novahub.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NovaWidget")
public class NovaWidgetPlugin extends Plugin {

    static final String PREFS = "nova_widget";

    /** update({ alarmLabel?, alarmTime?, eventTitle?, eventTime?, updatedAt? }) replaces the stored snapshot and redraws every widget. */
    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences.Editor ed = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        putOrRemove(ed, "alarmLabel", call.getString("alarmLabel"));
        putOrRemove(ed, "alarmTime", call.getString("alarmTime"));
        putOrRemove(ed, "eventTitle", call.getString("eventTitle"));
        putOrRemove(ed, "eventTime", call.getString("eventTime"));
        ed.putLong("updatedAt", call.getData().optLong("updatedAt", System.currentTimeMillis()));
        ed.apply();

        NovaWidgetProvider.refreshAll(ctx);

        call.resolve(new JSObject());
    }

    private static void putOrRemove(SharedPreferences.Editor ed, String key, String value) {
        if (value == null || value.trim().isEmpty()) {
            ed.remove(key);
        } else {
            ed.putString(key, value.trim());
        }
    }
}
