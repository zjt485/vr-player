#include <initializer_list>
#include "../VRFlow/Projection.h"
#include <cassert>
#include <cstdio>
using namespace vr;
void near(float x, float y) { assert(std::abs(x-y) < 0.00002f); }
int main() {
    for (float d : {0.f, 0.25f, 0.7f, 1.f}) {
        for (int deg = 45; deg <= 155; deg++) {
            float h = deg*pi/360.f;
            for (int i = -10; i <= 10; i++) {
                float x = i/10.f;
                Ray a = unproject(x, 0.43f, h, d);
                near(a.x*a.x+a.z*a.z,1);
                near(a.x/(d+a.z), x*std::sin(h)/(d+std::cos(h)));
                near(a.y/(d+a.z), 0.43f*std::sin(h)/(d+std::cos(h)));
                if (i==10) near(project(a,0,1).u,0.5f+h/pi);
                if (i==-10) near(project(a,0,1).u,0.5f-h/pi);
                UV b = project(unproject(-x,0.43f,h,d),pi,1);
                UV c = project(a,pi,1);
                if (b.u>=0) { near(b.u,1-c.u); near(b.v,c.v); }
            }
        }
    }
    Ray center = unproject(0,0,1,1);
    near(project(center,pi,1).u,0.5f);
    near(project(center,0,1).v,0.5f);
    near(project(rotate(center,0,1,1,0),0,1).u,1);
    near(project(rotate(center,1,0,0,1),0,1).v,0);
    near(project({1,0,0},pi,2).u,0.75f);
    near(project({0,1,0},pi,0.5f).v,0.25f);
    assert(project({0,0,-1},pi,1).u<0);
    puts("Projection tests passed");
}
