    @State private var preset = -1
    private var cameras: [(Double,Double,Double,Double)] {
        // long-edge FOV, Panini d, yaw, pitch. The same person moves from center to edge.
        let x, y, sign: Double
        switch ProcessInfo.processInfo.environment["TEST_MOVIE"] {
        case "wide": (x,y,sign) = (9,-21,-1)
        case "desk": (x,y,sign) = (0,-17,1)
        case "group": (x,y,sign) = (0,3,-1)
        case "hall": (x,y,sign) = (-10,-9,1)
        default: (x,y,sign) = (-20,6,1)
        }
        return [
            (118,0.85,0,0),
            (118,0.85,x,y),
            (118,0.85,x + sign*49,y),
            (118,0.00,x + sign*49,y),
            (118,1.00,x + sign*49,y),
            (118,1.00,x,y),
            (118,0.85,x + sign*49,y + 13),
            (118,1.00,x + sign*49,y + 13)
        ]
    }

    private func applyPreset() {
        let (fov,d,yaw,pitch) = cameras[preset]
        model.camera = Viewpoint(source:.vr180, eye:.mono, fov:fov, panini:d,
                                 lens:180, yaw:yaw, pitch:pitch)
        print("VRTEST camera",preset,"time",model.player.currentTime().seconds, fov,d,yaw,pitch)
    }
