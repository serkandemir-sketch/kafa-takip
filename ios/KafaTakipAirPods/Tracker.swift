// AirPods kafa hareketini (CMHeadphoneMotionManager) okuyup
// bilgisayardaki Kafa Takip programına UDP ile gönderir.
import Foundation
import CoreMotion
import Network
import UIKit

final class Tracker: NSObject, ObservableObject, CMHeadphoneMotionManagerDelegate {
    private let defaults = UserDefaults.standard

    @Published var host: String { didSet { defaults.set(host, forKey: "host") } }
    @Published var port: String { didSet { defaults.set(port, forKey: "port") } }
    @Published var invYaw: Bool { didSet { defaults.set(invYaw, forKey: "invYaw") } }
    @Published var invPitch: Bool { didSet { defaults.set(invPitch, forKey: "invPitch") } }
    @Published var invRoll: Bool { didSet { defaults.set(invRoll, forKey: "invRoll") } }

    @Published private(set) var running = false
    @Published private(set) var headphones = false
    @Published private(set) var pcOK = false
    @Published private(set) var message = ""
    @Published private(set) var yaw = 0.0
    @Published private(set) var pitch = 0.0
    @Published private(set) var roll = 0.0
    @Published private(set) var rate = 0

    private let motion = CMHeadphoneMotionManager()
    private var conn: NWConnection?
    private var reference: CMAttitude?
    private var wantCenter = true
    private var lastOK = Date.distantPast
    private var timer: Timer?
    private var count = 0

    override init() {
        let d = UserDefaults.standard
        host = d.string(forKey: "host") ?? ""
        port = d.string(forKey: "port") ?? "4243"
        invYaw = d.bool(forKey: "invYaw")
        invPitch = d.bool(forKey: "invPitch")
        invRoll = d.bool(forKey: "invRoll")
        super.init()
        motion.delegate = self
    }

    // MARK: - Başlat / durdur

    func start() {
        guard motion.isDeviceMotionAvailable else {
            message = "Bu iPhone kulaklık hareket verisini desteklemiyor (iOS 14 veya üstü gerekli)."
            return
        }
        if CMHeadphoneMotionManager.authorizationStatus() == .denied {
            message = "Hareket izni kapalı: Ayarlar → Kafa Takip → Hareket ve Fitness'ı açın."
            return
        }
        let h = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !h.isEmpty, let p = UInt16(port.trimmingCharacters(in: .whitespaces)),
              let nwPort = NWEndpoint.Port(rawValue: p) else {
            message = "Önce bilgisayarın adresini girin."
            return
        }
        connect(host: h, port: nwPort)
        wantCenter = true
        reference = nil
        running = true
        message = "AirPods bekleniyor…"
        UIApplication.shared.isIdleTimerDisabled = true
        motion.startDeviceMotionUpdates(to: .main) { [weak self] m, err in
            guard let self = self else { return }
            if let err = err {
                self.message = "Hareket verisi alınamadı: \(err.localizedDescription)"
                return
            }
            if let m = m { self.handle(m) }
        }
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
        send("{\"hello\":1}")
    }

    func stop() {
        motion.stopDeviceMotionUpdates()
        conn?.cancel()
        conn = nil
        timer?.invalidate()
        timer = nil
        running = false
        pcOK = false
        rate = 0
        message = ""
        UIApplication.shared.isIdleTimerDisabled = false
    }

    func center() { wantCenter = true }

    /// kafatakip://connect?host=192.168.1.20&port=4243
    func open(url: URL) {
        guard url.scheme?.lowercased() == "kafatakip",
              let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        let items = comps.queryItems ?? []
        if let h = items.first(where: { $0.name == "host" })?.value, !h.isEmpty { host = h }
        if let p = items.first(where: { $0.name == "port" })?.value, !p.isEmpty { port = p }
        if running { stop() }
        start()
    }

    // MARK: - Hareket

    private func handle(_ m: CMDeviceMotion) {
        headphones = true
        let att = m.attitude
        if wantCenter || reference == nil {
            reference = att.copy() as? CMAttitude
            wantCenter = false
        }
        if let ref = reference { att.multiply(byInverseOf: ref) }

        let deg = 180.0 / Double.pi
        // CoreMotion'da sola dönüş +yaw; opentrack'te sağa dönüş +yaw
        var y = -att.yaw * deg
        var p = att.pitch * deg
        var r = att.roll * deg
        if invYaw { y = -y }
        if invPitch { p = -p }
        if invRoll { r = -r }
        yaw = y; pitch = p; roll = r
        send(String(format: "{\"yaw\":%.3f,\"pitch\":%.3f,\"roll\":%.3f,\"x\":0,\"y\":0,\"z\":0}", y, p, r))
        count += 1
    }

    private func tick() {
        rate = count
        count = 0
        send("{\"hello\":1}")   // PC "ok" ile cevap verir → bağlantı göstergesi
        pcOK = Date().timeIntervalSince(lastOK) < 3.5
        guard running else { return }
        if rate == 0 {
            message = headphones
                ? "AirPods'tan veri gelmiyor. Kulaklıkların ikisi de takılı mı?"
                : "AirPods bekleniyor… Kulaklığı takıp iPhone'a bağlayın."
        } else if !pcOK {
            message = "Bilgisayar cevap vermiyor. Kafa Takip açık mı, adres doğru mu, aynı Wi-Fi'da mısınız?"
        } else {
            message = ""
        }
    }

    // MARK: - Ağ

    private func connect(host: String, port: NWEndpoint.Port) {
        conn?.cancel()
        let c = NWConnection(host: NWEndpoint.Host(host), port: port, using: .udp)
        c.stateUpdateHandler = { [weak self] st in
            if case .failed(let e) = st {
                DispatchQueue.main.async { self?.message = "Ağ hatası: \(e.localizedDescription)" }
            }
        }
        c.start(queue: DispatchQueue.global(qos: .userInteractive))
        conn = c
        receive(on: c)
    }

    private func receive(on c: NWConnection) {
        c.receiveMessage { [weak self] data, _, _, err in
            if let data = data, let s = String(data: data, encoding: .utf8) {
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    if s.contains("center") { self.wantCenter = true }
                    if s.contains("\"ok\"") { self.lastOK = Date(); self.pcOK = true }
                }
            }
            if err == nil { self?.receive(on: c) }
        }
    }

    private func send(_ s: String) {
        conn?.send(content: s.data(using: .utf8), completion: .contentProcessed { _ in })
    }

    // MARK: - Kulaklık bağlantısı

    func headphoneMotionManagerDidConnect(_ manager: CMHeadphoneMotionManager) {
        DispatchQueue.main.async { self.headphones = true }
    }

    func headphoneMotionManagerDidDisconnect(_ manager: CMHeadphoneMotionManager) {
        DispatchQueue.main.async { self.headphones = false }
    }
}
