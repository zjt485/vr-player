// A finger can deliver many positions per decoded frame. Retain one destination,
// with one active preview and a generation fence for a new drag/file/final seek.
struct SeekQueue {
    private(set) var generation = 0
    private var pending: Double?
    private var busy = false
    private var last = -Double.infinity

    mutating func cancel() {
        generation += 1
        busy = false
        pending = nil
        last = -.infinity
    }

    mutating func offer(_ seconds: Double) {
        pending = seconds
    }

    mutating func take(at now: Double) -> Double? {
        guard !busy, let pending, now - last >= 0.18 else { return nil }
        last = now
        busy = true
        self.pending = nil
        return pending
    }

    mutating func completed(_ token: Int) {
        if generation == token { busy = false }
    }

    static func target(_ seconds: Double, duration: Double) -> Double {
        max(0, min(seconds, duration-0.1))
    }

    static func fraction(_ x: Double, width: Double) -> Double {
        min(1,max(0,(x-8)/max(1,width-16)))
    }
}
