package com.tempmail.app;

import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 网络层：App 直接请求服务器 API（全部 GET，网关限制）。
 * 所有请求自动附加 sharecode 通过网关鉴权。
 * 网络在线程池执行，结果回调主线程。
 */
public class ApiClient {
    // 服务器地址（发布域名）—— 集中定义，便于远程/更新时统一修改
    // 可被服务器下发的 baseUrl 覆盖（见 setBase），实现域名远程切换无需重装
    public static String BASE = "https://a55f64015e2d6ad6a.app.workbuddy.host";
    public static final String SHARECODE = "XCNX44PLNV";
    public static void setBase(String b) { if (b != null && !b.isEmpty()) BASE = b; }

    private static final ExecutorService POOL = Executors.newFixedThreadPool(4);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    public interface Callback {
        void onSuccess(JSONObject data);
        void onError(String message);
    }

    /** 发起 GET 请求，params 为 null 或 key=value 已编码前的原值 */
    public static void get(String path, String[][] params, Callback cb) {
        POOL.execute(() -> {
            try {
                StringBuilder url = new StringBuilder(BASE + path);
                url.append(path.contains("?") ? "&" : "?")
                   .append("sharecode=").append(URLEncoder.encode(SHARECODE, "UTF-8"));
                if (params != null) {
                    for (String[] kv : params) {
                        url.append("&").append(URLEncoder.encode(kv[0], "UTF-8"))
                           .append("=").append(URLEncoder.encode(kv[1] == null ? "" : kv[1], "UTF-8"));
                    }
                }
                HttpURLConnection conn = (HttpURLConnection) new URL(url.toString()).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000); // 生成邮箱可能等上游，放宽到 60s
                conn.setRequestProperty("User-Agent", "TempMailApp/2.0 (Android)");
                conn.setDoInput(true);
                int code = conn.getResponseCode();
                BufferedReader br = new BufferedReader(new InputStreamReader(
                        code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream(), "UTF-8"));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                br.close();
                conn.disconnect();
                final String body = sb.toString();
                JSONObject json = new JSONObject(body);
                if (json.has("error")) {
                    final String msg = json.optString("error", "请求失败");
                    MAIN.post(() -> cb.onError(msg));
                } else {
                    MAIN.post(() -> cb.onSuccess(json));
                }
            } catch (Exception e) {
                final String msg = e.getMessage() == null ? "网络错误" : e.getMessage();
                MAIN.post(() -> cb.onError(msg));
            }
        });
    }

    /** 便捷：无参数 */
    public static void get(String path, Callback cb) {
        get(path, null, cb);
    }

    /** 分离成功/失败回调的便捷重载 */
    public interface Ok { void ok(JSONObject data); }
    public interface Err { void err(String msg); }
    public static void get(String path, String[][] params, Ok ok, Err err) {
        get(path, params, new Callback() {
            @Override public void onSuccess(JSONObject data) { ok.ok(data); }
            @Override public void onError(String message) { if (err != null) err.err(message); }
        });
    }
    public static void get(String path, Ok ok, Err err) {
        get(path, null, ok, err);
    }
}
