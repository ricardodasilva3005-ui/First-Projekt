package app.teilo.mobile

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.Base64
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import kotlin.concurrent.thread

/**
 * Shows the bundled web app. This class only moves files in and out:
 * everything else, including all geometry, happens in web/src.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var chooser: ValueCallback<Array<Uri>>? = null
    private var incoming: Uri? = null
    private var ready = false
    private var outFile: File? = null
    private var outStream: OutputStream? = null
    private var outMime = ""

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (state == null) incoming = fileFrom(intent)
        web = WebView(this)
        val frame = FrameLayout(this)
        frame.setBackgroundColor(getColor(R.color.bed))
        frame.addView(web)
        frame.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            } else v.onApplyWindowInsets(insets)
        }
        setContentView(frame)
        setUpWeb()
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }
        web.loadUrl("$ORIGIN/web/index.html")
    }

    private fun setUpWeb() {
        web.settings.javaScriptEnabled = true
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = true // the file picker hands over content:// files
        web.settings.textZoom = 100
        web.overScrollMode = WebView.OVER_SCROLL_NEVER
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/web/inbox/") { inbox() }
            .addPathHandler("/web/", WebPath())
            .build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                assets.shouldInterceptRequest(request.url) ?: notFound() // nothing ever reaches a network

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                !request.url.toString().startsWith("$ORIGIN/web/")

            override fun onPageFinished(view: WebView, url: String) {
                ready = true
                offerIncoming()
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Toast.makeText(this@MainActivity, "Der Speicher hat nicht gereicht. Teilo startet neu.", Toast.LENGTH_LONG).show()
                ready = false
                recreate()
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                chooser?.onReceiveValue(null)
                chooser = callback
                start(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN)
                return true
            }
        }
        web.addJavascriptInterface(Bridge(), "TeiloNative")
    }

    private inner class WebPath : WebViewAssetLoader.PathHandler {
        private val inner = WebViewAssetLoader.AssetsPathHandler(this@MainActivity)
        override fun handle(path: String): WebResourceResponse? {
            val r = inner.handle("web/$path") ?: return null
            // Module scripts and WebAssembly insist on exact types.
            when (path.substringAfterLast('.')) {
                "js" -> r.mimeType = "text/javascript"
                "wasm" -> r.mimeType = "application/wasm"
                "svg" -> r.mimeType = "image/svg+xml"
                "woff2" -> r.mimeType = "font/woff2"
                "txt" -> { r.mimeType = "text/plain"; r.encoding = "utf-8" }
            }
            return r
        }
    }

    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "".byteInputStream())

    // ---------- files from other apps ----------

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        fileFrom(intent)?.let { incoming = it; offerIncoming() }
    }

    private fun fileFrom(i: Intent?): Uri? {
        val uri = when (i?.action) {
            Intent.ACTION_VIEW -> i.data
            Intent.ACTION_SEND -> if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                else @Suppress("DEPRECATION") i.getParcelableExtra(Intent.EXTRA_STREAM)
            else -> null
        }
        // Only files another app shares on purpose, never our own private ones.
        return uri?.takeIf { it.scheme == "content" && it.authority != "$packageName.files" }
    }

    private fun offerIncoming() {
        val uri = incoming ?: return
        if (!ready) return
        thread {
            val name = displayName(uri)
            runOnUiThread { js("window.teiloOpen('./inbox/${System.nanoTime()}', ${JSONObject.quote(name)})") }
        }
    }

    private fun displayName(uri: Uri): String = try {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (e: Exception) { null } ?: uri.lastPathSegment ?: "Modell"

    private fun inbox(): WebResourceResponse = try {
        WebResourceResponse("application/octet-stream", null, contentResolver.openInputStream(incoming!!)!!)
    } catch (e: Exception) { notFound() }

    // ---------- saving and sharing ----------

    /** Called on a background thread by the page, one call after the other. */
    private inner class Bridge {
        @JavascriptInterface
        fun begin(name: String, mime: String) {
            outStream?.close()
            val dir = File(cacheDir, "out")
            dir.deleteRecursively()
            dir.mkdirs()
            outFile = File(dir, name.replace(Regex("[\\\\/:*?\"<>|]"), "_"))
            outStream = FileOutputStream(outFile!!).buffered()
            outMime = mime
        }

        @JavascriptInterface
        fun append(base64: String) { outStream!!.write(Base64.decode(base64, Base64.DEFAULT)) }

        @JavascriptInterface
        fun finish(share: Boolean) {
            outStream!!.close()
            outStream = null
            val file = outFile!!
            runOnUiThread {
                if (share) {
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.files", file)
                    val send = Intent(Intent.ACTION_SEND).setType(outMime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    send.clipData = android.content.ClipData.newRawUri(file.name, uri)
                    startActivity(Intent.createChooser(send, null))
                    saved(true)
                } else {
                    // octet-stream keeps Android from appending a second file extension
                    start(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(if (outMime == "application/zip") outMime else "application/octet-stream")
                        .putExtra(Intent.EXTRA_TITLE, file.name), SAVE)
                }
            }
        }
    }

    private fun saved(ok: Boolean) = js("window.teiloSaved && window.teiloSaved($ok)")

    private fun start(intent: Intent, code: Int) = try {
        @Suppress("DEPRECATION") startActivityForResult(intent, code)
    } catch (e: Exception) {
        onActivityResult(code, RESULT_CANCELED, null)
        Toast.makeText(this, "Auf diesem Gerät fehlt eine Dateiauswahl.", Toast.LENGTH_LONG).show()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        val uri = data?.data?.takeIf { result == RESULT_OK }
        when (code) {
            OPEN -> { chooser?.onReceiveValue(uri?.let { arrayOf(it) }); chooser = null }
            SAVE -> if (uri == null) saved(false) else thread {
                val ok = try {
                    contentResolver.openOutputStream(uri, "wt")!!.use { out -> outFile!!.inputStream().use { it.copyTo(out) } }
                    true
                } catch (e: Exception) { false }
                runOnUiThread {
                    if (!ok) Toast.makeText(this, "Die Datei konnte dort nicht gespeichert werden.", Toast.LENGTH_LONG).show()
                    saved(ok)
                }
            }
        }
    }

    // ---------- back key ----------

    private fun back() {
        if (!ready) { moveTaskToBack(true); return }
        web.evaluateJavascript("window.teiloBack()") { if (it != "true") moveTaskToBack(true) }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = back()

    private fun js(code: String) { if (ready) web.evaluateJavascript(code, null) }

    override fun onDestroy() {
        (web.parent as? FrameLayout)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    private companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        const val OPEN = 1
        const val SAVE = 2
    }
}
