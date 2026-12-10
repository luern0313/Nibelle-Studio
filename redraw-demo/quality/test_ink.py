import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np

from ink import correspondence, evidence, flags
from review import measure_routes
from elements import changes, element_counts


class InkChecks(unittest.TestCase):
    def test_count_by_layer_without_collapsing_paint_passes(self):
        svg='''<svg xmlns="http://www.w3.org/2000/svg"><defs><path d="M0 0L2 2"/></defs>
        <g id="garment"><g id="base"><rect fill="red"/></g><g id="highlight" data-paint-role="light"><path d="M0 0L2 2L2 0Z"/></g>
        <g id="ink" style="fill:none;stroke:black">PENS</g></g></svg>'''
        with TemporaryDirectory() as folder:
            p=Path(folder)/"part.nibsvg"
            p.write_text(svg.replace("PENS",'<path d="M0 0L2 2"/><path d="M2 2L4 3"/>'),encoding="utf-8")
            previous=element_counts(p)
            self.assertEqual(len(previous["continuation_candidates"]),1)
            p.write_text(svg.replace("PENS",'<g id="behind"><path d="M0 0L2 2"/></g><g id="front"><path d="M2 2L4 3"/></g>'),encoding="utf-8")
            self.assertEqual(element_counts(p)["continuation_candidates"],[])
            p.write_text(svg.replace("PENS",'<path d="M0 0Q2 2 4 3"/>'),encoding="utf-8")
            current=element_counts(p)
            self.assertEqual(current["total"]["elements"],3)
            self.assertEqual(current["layers"]["highlight"]["lights"],1)
            self.assertEqual(changes(previous,current)["including_children"]["garment"]["strokes"],-1)
            self.assertEqual(changes(previous,current)["including_children"]["base"]["colors"],0)
            p.write_text(svg.replace("PENS",'<path d="M0 0L2 2M2 2L4 3"/>'),encoding="utf-8")
            self.assertEqual(element_counts(p)["layers"]["ink"]["multi_move_strokes"],1)
    def setUp(self):
        self.domain=np.ones((90,180),bool)
        self.ref=np.full((90,180,3),235,np.uint8)
        cv2.line(self.ref,(10,40),(170,40),(65,40,38),2,cv2.LINE_AA)
        self.route={"stroke":[[12,40.5],[167,40.5]]}

    def test_missing_extra_and_colour_step(self):
        candidate=self.ref.copy()
        candidate[:,75:101]=235
        cv2.line(candidate,(70,68),(120,68),(40,30,25),2)
        ref=evidence(self.ref,self.domain)
        drawn=evidence(candidate,self.domain)
        found,_=flags(self.domain.shape,correspondence(ref,drawn))
        supported,_=flags(self.domain.shape,correspondence(drawn,ref))
        self.assertGreater(np.count_nonzero(ref[0]&~found),16)
        self.assertGreater(np.count_nonzero(drawn[0]&~supported),30)
        flat=np.full_like(self.ref,235)
        flat[:,85:]=(132,141,165)
        self.assertFalse(evidence(flat,self.domain)[0][10:-10,10:-10].any())
        gap=measure_routes(self.ref,candidate,self.route)["stroke"]
        self.assertGreater(gap["longest_gap_px"],18)
        self.assertLess(gap["coverage"],.91)

    def test_wobble_distinguishes_motion_from_constant_offset(self):
        def stroke(y):
            img=np.full_like(self.ref,235)
            x=np.arange(10,171)
            points=np.int32(np.c_[x,y(x)].round())
            cv2.polylines(img,[points],False,(65,40,38),2,cv2.LINE_AA)
            return measure_routes(self.ref,img,self.route)["stroke"]
        straight=stroke(lambda x:42+0*x)
        wavy=stroke(lambda x:40+2.3*np.sin(x*.36))
        self.assertGreater(straight["offset_p95_px"],1)
        self.assertGreater(wavy["coverage"],.9)
        self.assertGreater(wavy["local_wobble_p95_px"],straight["local_wobble_p95_px"]+.5)

    def test_route_domain_limits_core_and_both_colour_banks(self):
        domain=np.zeros_like(self.domain)
        domain[38:43,30:58]=True
        result=measure_routes(self.ref,self.ref,self.route,domain=domain)["stroke"]
        self.assertGreater(result["reference_samples"],0)
        self.assertLessEqual(result["reference_samples"],28)
        self.assertEqual(result["coverage"],1)
        self.assertIsNone(result["bank_rgb_mae"])
        with self.assertRaisesRegex(ValueError,"重复点"):
            measure_routes(self.ref,self.ref,{"bad":[[8,8],[8,8]]})


if __name__=="__main__":
    unittest.main()
