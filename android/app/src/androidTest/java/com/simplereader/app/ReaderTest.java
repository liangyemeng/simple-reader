package com.simplereader.app;

import static org.junit.Assert.*;
import android.content.Intent;
import android.util.Base64;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class ReaderTest {
    private String evaluate(WebView view, String js) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() ->
            view.evaluateJavascript(js, value -> { result.set(value); latch.countDown(); }));
        assertTrue("JavaScript response timeout", latch.await(15, TimeUnit.SECONDS));
        return result.get();
    }

    private void waitFor(WebView view, String expression) throws Exception {
        for (int i = 0; i < 120; i++) {
            if ("true".equals(evaluate(view, expression))) return;
            Thread.sleep(500);
        }
        fail("Timed out: " + expression + " result=" + evaluate(view, "window.testResult || document.body.innerText"));
    }

    @Test public void importReadAndPersist() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        assertEquals("com.simplereader.app", context.getPackageName());
        Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        MainActivity activity = (MainActivity) instrumentation.startActivitySync(intent);
        WebView view = activity.getBridge().getWebView();
        waitFor(view, "!!window.api && !!document.querySelector('.shelf-page')");
        String encoded;
        try (var stream = instrumentation.getContext().getAssets().open("sample.epub")) {
            encoded = Base64.encodeToString(stream.readAllBytes(), Base64.NO_WRAP);
        }
        String script = "(async () => { try {"
            + "const bytes=Uint8Array.from(atob('" + encoded + "'), c=>c.charCodeAt(0));"
            + "const original=HTMLInputElement.prototype.click;"
            + "HTMLInputElement.prototype.click=function(){const dt=new DataTransfer();dt.items.add(new File([bytes],'sample.epub',{type:'application/epub+zip'}));this.files=dt.files;this.dispatchEvent(new Event('change'));};"
            + "let imported;try{imported=await window.api.importBook();}finally{HTMLInputElement.prototype.click=original;}"
            + "if(!imported)throw Error('import cancelled');const id=imported.book.id;"
            + "if(!(await window.api.readBook(id)).byteLength)throw Error('missing EPUB bytes');"
            + "await window.api.saveProgress(id,{percentage:25,updatedAt:Date.now(),readingSeconds:60});"
            + "await window.api.addBookmark(id,{cfi:'epubcfi(/6/2!/4/2/1:0)'});"
            + "await window.api.addAnnotation(id,{type:'highlight',cfi:'epubcfi(/6/2!/4/2/1:0)',text:'sample',color:'yellow'});"
            + "await window.api.saveSettings({theme:'sepia'});window.testResult='saved';location.reload();"
            + "}catch(e){window.testResult=String(e);}})();";
        evaluate(view, script);
        waitFor(view, "!!document.querySelector('.book-card')");
        evaluate(view, "(async()=>{try{const books=await window.api.listBooks();const b=books[0];const n=await window.api.listNotes(b.id);if(b.progress.percentage!==25||n.bookmarks.length!==1||n.annotations.length!==1||(await window.api.getSettings()).theme!=='sepia')throw Error('persistence mismatch');window.testResult='persisted';}catch(e){window.testResult=String(e);}})()");
        waitFor(view, "window.testResult === 'persisted'");
        evaluate(view, "document.querySelector('.book-card').click()");
        waitFor(view, "!!document.querySelector('.reader-host iframe') && !document.querySelector('.reader-loading')");
        waitFor(view, "!!document.querySelector('.reader-host iframe').contentDocument.body.textContent.trim()");
        instrumentation.runOnMainSync(activity::finish);
    }
}
