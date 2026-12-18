package dev.botdot.app.data

import kotlinx.cinterop.BetaInteropApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.addressOf
import kotlinx.cinterop.usePinned
import platform.Foundation.NSData
import platform.Foundation.create
import platform.posix.memcpy

/** The bytes of [data] (a picked screenshot) as the shared layer takes them, copied at once. */
@OptIn(ExperimentalForeignApi::class)
fun bytesOf(data: NSData): ByteArray = ByteArray(data.length.toInt()).apply {
    if (isNotEmpty()) usePinned { memcpy(it.addressOf(0), data.bytes, data.length) }
}

/** [bytes] as NSData (a voice conversation's speech, for the speaker), copied. */
@OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)
fun dataOf(bytes: ByteArray): NSData =
    if (bytes.isEmpty()) NSData() else bytes.usePinned { NSData.create(bytes = it.addressOf(0), length = bytes.size.toULong()) }
