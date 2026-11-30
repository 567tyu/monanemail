package com.tempmail.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 本地存储：账号 token、邮箱、邮件缓存、远程配置缓存、公告已读、主题。
 * 相当于网页版的 localStorage。
 */
public class Store {
    private static final String P = "tm_app_store";
    private final SharedPreferences sp;

    public Store(Context c) {
        sp = c.getSharedPreferences(P, Context.MODE_PRIVATE);
    }

    private void put(String k, String v) { sp.edit().putString(k, v).apply(); }
    private String get(String k, String d) { return sp.getString(k, d); }

    // ---- 登录 token ----
    public String token() { return get("token", ""); }
    public void setToken(String t) { put("token", t); }
    public String username() { return get("username", ""); }
    public void setUsername(String u) { put("username", u); }

    // ---- 邮箱 ----
    public String alias() { return get("alias", ""); }
    public String mailToken() { return get("mailToken", ""); }
    public String line() { return get("line", "outlook"); }
    public String via() { return get("via", "hiomail"); }
    public String customPrefix() { return get("customPrefix", ""); }
    public void setCustomPrefix(String p) { put("customPrefix", p == null ? "" : p.trim().toLowerCase()); }
    public void setMailbox(String alias, String token, String line, String via) {
        sp.edit().putString("alias", alias).putString("mailToken", token)
                .putString("line", line).putString("via", via).apply();
    }
    public void clearMailbox() {
        sp.edit().remove("alias").remove("mailToken").apply();
    }

    // ---- 邮件缓存 ----
    public void setMessages(JSONArray arr) { put("messages", arr.toString()); }
    public JSONArray messages() {
        try { return new JSONArray(get("messages", "[]")); }
        catch (JSONException e) { return new JSONArray(); }
    }

    // ---- 远程配置缓存（服务器下发，本地缓存以便离线也能看到上次配置）----
    public void setConfig(JSONObject cfg) { put("config", cfg.toString()); }
    public JSONObject config() {
        try { return new JSONObject(get("config", "{}")); }
        catch (JSONException e) { return new JSONObject(); }
    }
    public void setAnnouncements(JSONArray arr) { put("announcements", arr.toString()); }
    public JSONArray announcements() {
        try { return new JSONArray(get("announcements", "[]")); }
        catch (JSONException e) { return new JSONArray(); }
    }
    /** 已读公告 id 集合（避免每次启动都弹） */
    public boolean announceRead(String id) { return sp.getBoolean("an_read_" + id, false); }
    public void markAnnounceRead(String id) { sp.edit().putBoolean("an_read_" + id, true).apply(); }

    // ---- App 本地版本（用于对比服务器版本决定是否提示更新）----
    public static final int LOCAL_VERSION_CODE = 12;
    public static final String LOCAL_VERSION_NAME = "12.0";

    // ---- 主题 ----
    public String theme() { return get("theme", "light"); }
    public void setTheme(String t) { put("theme", t); }
    /** 一次性迁移：升级到 v9 切回浅色（用户反馈深色太深），之后仍可手动切换 */
    public void migrateThemeOnce() {
        if (sp.getInt("theme_migrated_v", 0) < 9) {
            setTheme("light");
            sp.edit().putInt("theme_migrated_v", 9).apply();
        }
    }
}
