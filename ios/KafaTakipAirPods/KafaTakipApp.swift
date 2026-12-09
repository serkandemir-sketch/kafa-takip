import SwiftUI

@main
struct KafaTakipApp: App {
    @StateObject private var tracker = Tracker()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(tracker)
                .onOpenURL { tracker.open(url: $0) }
        }
    }
}
