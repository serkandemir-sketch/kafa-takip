import SwiftUI

private let bg = Color(red: 0.07, green: 0.08, blue: 0.12)
private let panel = Color(red: 0.12, green: 0.14, blue: 0.20)
private let accent = Color(red: 0.36, green: 0.55, blue: 1.0)

struct ContentView: View {
    @EnvironmentObject var t: Tracker
    @State private var dark = false
    @State private var savedBrightness: CGFloat = 0.5

    var body: some View {
        ZStack {
            bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    header
                    pcCard
                    statusCard
                    valuesCard
                    buttons
                    invertCard
                    Text("İpucu: AirPods iPhone'a bağlı olmalı. Oyunda ekrana düz bakarken \"Ortala\"ya ya da bilgisayarda ortala tuşuna (varsayılan F9) basın; zamanla kayma olursa tekrar ortalayın.")
                        .font(.footnote).foregroundColor(.gray)
                }
                .padding()
            }
            if dark {
                Color.black.ignoresSafeArea()
                    .overlay(Text("Geri dönmek için dokunun").font(.footnote).foregroundColor(Color(white: 0.15)))
                    .onTapGesture { setDark(false) }
            }
        }
        .preferredColorScheme(.dark)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("🎧 Kafa Takip").font(.largeTitle.weight(.bold))
            Text("AirPods kafa hareketini bilgisayardaki Kafa Takip programına gönderir.")
                .font(.subheadline).foregroundColor(.gray)
        }
    }

    private var pcCard: some View {
        Card(title: "Bilgisayar") {
            TextField("PC adresi (ör. 192.168.1.20)", text: $t.host)
                .keyboardType(.numbersAndPunctuation)
                .autocapitalization(.none)
                .disableAutocorrection(true)
                .padding(10).background(bg).cornerRadius(8)
                .disabled(t.running)
            HStack {
                Text("Port").foregroundColor(.gray)
                TextField("4243", text: $t.port)
                    .keyboardType(.numberPad)
                    .padding(10).background(bg).cornerRadius(8)
                    .disabled(t.running)
            }
            Text("Kafa Takip programındaki AirPods QR kodunu iPhone kamerasıyla okutursanız adres kendiliğinden girilir.")
                .font(.footnote).foregroundColor(.gray)
        }
    }

    private var statusCard: some View {
        Card(title: "Durum") {
            StatusRow(ok: t.headphones, text: t.headphones ? "AirPods bağlı" : "AirPods bağlı değil")
            StatusRow(ok: t.pcOK, text: t.pcOK ? "Bilgisayara bağlı" : "Bilgisayar bağlantısı yok")
            StatusRow(ok: t.rate > 0, text: "Gönderilen: \(t.rate) /sn")
            if !t.message.isEmpty {
                Text(t.message).font(.footnote).foregroundColor(.orange)
            }
        }
    }

    private var valuesCard: some View {
        HStack(spacing: 10) {
            Value(name: "Yaw", value: t.yaw)
            Value(name: "Pitch", value: t.pitch)
            Value(name: "Roll", value: t.roll)
        }
    }

    private var buttons: some View {
        VStack(spacing: 10) {
            Button(action: { t.running ? t.stop() : t.start() }) {
                Text(t.running ? "Durdur" : "Başlat")
                    .font(.headline).frame(maxWidth: .infinity).padding()
                    .background(t.running ? Color.red.opacity(0.8) : accent)
                    .foregroundColor(.white).cornerRadius(12)
            }
            HStack(spacing: 10) {
                Button(action: { t.center() }) {
                    Text("Ortala").font(.headline).frame(maxWidth: .infinity).padding()
                        .background(panel).foregroundColor(.white).cornerRadius(12)
                }
                Button(action: { setDark(true) }) {
                    Text("Ekranı karart").font(.headline).frame(maxWidth: .infinity).padding()
                        .background(panel).foregroundColor(.white).cornerRadius(12)
                }
                .disabled(!t.running)
            }
        }
    }

    private var invertCard: some View {
        Card(title: "Yönü ters çevir") {
            Toggle("Sağa-sola (yaw)", isOn: $t.invYaw)
            Toggle("Yukarı-aşağı (pitch)", isOn: $t.invPitch)
            Toggle("Yana yatma (roll)", isOn: $t.invRoll)
            Text("Oyunda bir eksen ters gidiyorsa buradan çevirin.").font(.footnote).foregroundColor(.gray)
        }
    }

    private func setDark(_ on: Bool) {
        if on { savedBrightness = UIScreen.main.brightness; UIScreen.main.brightness = 0.01 }
        else { UIScreen.main.brightness = savedBrightness }
        dark = on
    }
}

private struct Card<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline)
            content()
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(panel)
        .cornerRadius(12)
    }
}

private struct StatusRow: View {
    let ok: Bool
    let text: String
    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(ok ? Color.green : Color.gray).frame(width: 10, height: 10)
            Text(text)
        }
    }
}

private struct Value: View {
    let name: String
    let value: Double
    var body: some View {
        VStack(spacing: 4) {
            Text(name).font(.caption).foregroundColor(.gray)
            Text(String(format: "%.1f°", value)).font(.title3.monospacedDigit().weight(.semibold))
        }
        .frame(maxWidth: .infinity).padding(.vertical, 12)
        .background(panel).cornerRadius(12)
    }
}
