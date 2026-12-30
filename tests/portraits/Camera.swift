    @State private var preset = -1
    private var cameras: [(Double,Double,Double,Double)] {
        // long-edge FOV, Panini d, yaw, pitch. The same person moves from center to edge.
        let street = ProcessInfo.processInfo.arguments.contains("--8k")
        let x = street ? 9.0 : -20.0
        let y = street ? -21.0 : 6.0
        let sign = street ? -1.0 : 1.0
        return [
            (118,0.85,0,0),
            (118,0.85,x,y),
            (118,0.85,x + sign*49,y),
            (118,0.00,x + sign*49,y),
            (118,1.00,x + sign*49,y),
            (145,0.85,x + sign*61,y),
            (118,0.85,x + sign*49,y + 13),
            (100,1.00,x + sign*39,y)
        ]
    }

    private func applyPreset() {
        let (fov,d,yaw,pitch) = cameras[preset]
        model.camera = Viewpoint(source:.vr180, eye:.mono, fov:fov, panini:d,
                                 lens:180, yaw:yaw, pitch:pitch)
        print("VRTEST camera",preset,"time",model.player.currentTime().seconds, fov,d,yaw,pitch)
    }
