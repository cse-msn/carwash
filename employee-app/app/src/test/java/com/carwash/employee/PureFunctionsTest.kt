package com.carwash.employee

import com.carwash.employee.sync.ImageUtil
import com.carwash.employee.ui.WhatsAppLinks
import org.junit.Assert.*
import org.junit.Test

// UNTESTED: written without Android tooling. Run with ./gradlew testDebugUnitTest in Android Studio.
class PureFunctionsTest {
    @Test fun normalizesNumbers() {
        assertEquals("919876543210", WhatsAppLinks.normalizeNumber("9876543210"))
        assertEquals("919876543210", WhatsAppLinks.normalizeNumber("+91 98765 43210"))
        assertEquals("919876543210", WhatsAppLinks.normalizeNumber("919876543210"))
        assertNull(WhatsAppLinks.normalizeNumber("12345"))
        assertNull(WhatsAppLinks.normalizeNumber("5876543210"))
        assertNull(WhatsAppLinks.normalizeNumber(null))
    }

    @Test fun messageUsesIstAndFormat() {
        // 2026-03-05 04:30 UTC = 10:00 AM IST
        val m = WhatsAppLinks.message("2026-03-05T04:30:00Z", "MH12AB1234")
        assertTrue(m.contains("Date: 05 Mar 2026"))
        assertTrue(m.contains("Time: 10:00 AM"))
        assertTrue(m.contains("Vehicle: MH12AB1234"))
        assertTrue(m.startsWith("Hello! Your car cleaning has been completed."))
    }

    @Test fun urlIsEncoded() {
        val u = WhatsAppLinks.url("919876543210", "a b\nc&d")
        assertEquals("https://wa.me/919876543210?text=a%20b%0Ac%26d", u)
    }

    @Test fun scalesDownOnly() {
        assertEquals(1200 to 900, ImageUtil.scaledSize(1200, 900))
        assertEquals(1600 to 1200, ImageUtil.scaledSize(4000, 3000))
        assertEquals(1200 to 1600, ImageUtil.scaledSize(3000, 4000))
    }
}
